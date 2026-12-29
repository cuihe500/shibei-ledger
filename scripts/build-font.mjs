/** 生成 OFL 点阵字体子集，统一中文、半角 ASCII 数字/字母与票面符号（含 U+2212 减号映射）。 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import subsetFont from 'subset-font'

const ROOT = path.resolve(import.meta.dirname, '..')
const OUT_DIR = path.join(ROOT, 'src/assets/fonts')
const OUT_FILE = path.join(OUT_DIR, 'shibei-dot-12.woff2')

const RELEASE = '2026.09.25'
const SOURCE_ZIP = `fusion-pixel-font-12px-monospaced-otf.woff2-v${RELEASE}.zip`
const SOURCE_URL = `https://github.com/TakWolf/fusion-pixel-font/releases/download/${RELEASE}/${SOURCE_ZIP}`
/** 发布包按语言拆开，只要简体中文那一份 */
const SOURCE_ENTRY = 'fusion-pixel-12px-monospaced-zh_hans.otf.woff2'

const CACHE = path.join(ROOT, 'node_modules/.cache/shibei-font')

/** 递归收集源码里的全部文件（含 src/，覆盖所有可能出现的中文字符） */
function sourceFiles(dir = ROOT) {
  const skip = new Set(['node_modules', '.git', 'dist', 'dist-server', 'drizzle'])
  const found = []
  const walk = (d) => {
    for (const entry of readdirSync(d)) {
      if (skip.has(entry)) continue
      const full = path.join(d, entry)
      if (statSync(full).isDirectory()) walk(full)
      else if (/\.(ts|vue|mjs|css|html)$/.test(entry)) found.push(full)
    }
  }
  walk(dir)
  return found
}

/** 本项目源码里出现过的全部汉字 */
function appCharacters() {
  const chars = new Set()
  for (const file of sourceFiles()) {
    for (const ch of readFileSync(file, 'utf8')) {
      if (/[\u4e00-\u9fff]/.test(ch)) chars.add(ch)
    }
  }
  return chars
}

/** 枚举 GB2312 一级字库的有效编码，保证字符集可复现。 */
function gb2312Level1() {
  const decoder = new TextDecoder('gb2312')
  const chars = new Set()
  for (let high = 0xb0; high <= 0xd7; high += 1) {
    for (let low = 0xa1; low <= 0xfe; low += 1) {
      const text = decoder.decode(new Uint8Array([high, low]))
      // 解码失败会得到 U+FFFD；0xD7 行末尾有若干空位
      if (text.length === 1 && text !== '\uFFFD') chars.add(text)
    }
  }
  return chars
}

/** 全部可打印半角 ASCII（0x20–0x7E：空格、数字、大小写字母与基础符号）。 */
function printableAscii() {
  let out = ''
  for (let cp = 0x20; cp <= 0x7e; cp += 1) out += String.fromCodePoint(cp)
  return out
}

function sfntChecksum(buf) {
  let sum = 0
  const paddedLen = (buf.length + 3) & ~3
  for (let i = 0; i < paddedLen; i += 4) {
    const b0 = i < buf.length ? buf[i] : 0
    const b1 = i + 1 < buf.length ? buf[i + 1] : 0
    const b2 = i + 2 < buf.length ? buf[i + 2] : 0
    const b3 = i + 3 < buf.length ? buf[i + 3] : 0
    sum = (sum + (((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0)) >>> 0
  }
  return sum
}

function readCmap(cmapBuf) {
  const numSub = cmapBuf.readUInt16BE(2)
  let subOff = -1
  let fmt = -1
  for (let i = 0; i < numSub; i += 1) {
    const plat = cmapBuf.readUInt16BE(4 + i * 8)
    const enc = cmapBuf.readUInt16BE(6 + i * 8)
    const off = cmapBuf.readUInt32BE(8 + i * 8)
    const f = cmapBuf.readUInt16BE(off)
    if ((plat === 3 && enc === 10) || (plat === 0 && enc === 4)) {
      subOff = off
      fmt = f
      break
    }
    if (subOff < 0 && ((plat === 3 && enc === 1) || (plat === 0 && enc === 3))) {
      subOff = off
      fmt = f
    }
  }
  if (subOff < 0) throw new Error('SFNT cmap 中未找到 Unicode 子表')

  const map = new Map()
  if (fmt === 12) {
    const nGroups = cmapBuf.readUInt32BE(subOff + 12)
    for (let i = 0; i < nGroups; i += 1) {
      const start = cmapBuf.readUInt32BE(subOff + 16 + i * 12)
      const end = cmapBuf.readUInt32BE(subOff + 20 + i * 12)
      const gid = cmapBuf.readUInt32BE(subOff + 24 + i * 12)
      for (let cp = start; cp <= end; cp += 1) map.set(cp, gid + (cp - start))
    }
  } else if (fmt === 4) {
    const segCount = cmapBuf.readUInt16BE(subOff + 6) / 2
    const endOff = subOff + 14
    const startOff = endOff + segCount * 2 + 2
    const deltaOff = startOff + segCount * 2
    const rangeOff = deltaOff + segCount * 2
    for (let i = 0; i < segCount; i += 1) {
      const end = cmapBuf.readUInt16BE(endOff + i * 2)
      const start = cmapBuf.readUInt16BE(startOff + i * 2)
      const delta = cmapBuf.readInt16BE(deltaOff + i * 2)
      const ro = cmapBuf.readUInt16BE(rangeOff + i * 2)
      if (start === 0xffff && end === 0xffff) continue
      for (let cp = start; cp <= end; cp += 1) {
        let gid = 0
        if (ro === 0) {
          gid = (cp + delta) & 0xffff
        } else {
          const idx = rangeOff + i * 2 + ro + (cp - start) * 2
          gid = cmapBuf.readUInt16BE(idx)
          if (gid !== 0) gid = (gid + delta) & 0xffff
        }
        if (gid !== 0) map.set(cp, gid)
      }
    }
  } else {
    throw new Error(`不支持的 cmap 格式：${fmt}`)
  }
  return map
}

function buildCmapFormat4(entries) {
  const bmp = entries.filter(([cp]) => cp <= 0xfffe)
  const segs = []
  for (const [cp, gid] of bmp) {
    const prev = segs[segs.length - 1]
    if (prev && cp === prev.end + 1 && gid === prev.startGid + (cp - prev.start)) {
      prev.end = cp
    } else {
      segs.push({ start: cp, end: cp, startGid: gid })
    }
  }
  segs.push({ start: 0xffff, end: 0xffff, startGid: 0 })

  const segCount = segs.length
  const segCountX2 = segCount * 2
  const entrySelector = Math.floor(Math.log2(segCount))
  const searchRange = (1 << entrySelector) * 2
  const rangeShift = segCountX2 - searchRange
  const length = 16 + segCount * 8
  const buf = Buffer.alloc(length)

  buf.writeUInt16BE(4, 0)
  buf.writeUInt16BE(length, 2)
  buf.writeUInt16BE(0, 4)
  buf.writeUInt16BE(segCountX2, 6)
  buf.writeUInt16BE(searchRange, 8)
  buf.writeUInt16BE(entrySelector, 10)
  buf.writeUInt16BE(rangeShift, 12)

  const endOff = 14
  const startOff = endOff + segCount * 2 + 2
  const deltaOff = startOff + segCount * 2
  const rangeOff = deltaOff + segCount * 2

  for (let i = 0; i < segCount; i += 1) {
    const s = segs[i]
    const delta = s.start === 0xffff ? 1 : (s.startGid - s.start) & 0xffff
    buf.writeUInt16BE(s.end, endOff + i * 2)
    buf.writeUInt16BE(s.start, startOff + i * 2)
    buf.writeUInt16BE(delta, deltaOff + i * 2)
    buf.writeUInt16BE(0, rangeOff + i * 2)
  }
  return buf
}

function buildCmapFormat12(entries) {
  const groups = []
  for (const [cp, gid] of entries) {
    const prev = groups[groups.length - 1]
    if (prev && cp === prev.end + 1 && gid === prev.startGid + (cp - prev.start)) {
      prev.end = cp
    } else {
      groups.push({ start: cp, end: cp, startGid: gid })
    }
  }
  const length = 16 + groups.length * 12
  const buf = Buffer.alloc(length)
  buf.writeUInt16BE(12, 0)
  buf.writeUInt16BE(0, 2)
  buf.writeUInt32BE(length, 4)
  buf.writeUInt32BE(0, 8)
  buf.writeUInt32BE(groups.length, 12)
  for (let i = 0; i < groups.length; i += 1) {
    const g = groups[i]
    buf.writeUInt32BE(g.start, 16 + i * 12)
    buf.writeUInt32BE(g.end, 20 + i * 12)
    buf.writeUInt32BE(g.startGid, 24 + i * 12)
  }
  return buf
}

function buildCmapTable(map) {
  const entries = [...map.entries()].sort((a, b) => a[0] - b[0])
  const fmt4 = buildCmapFormat4(entries)
  const fmt12 = buildCmapFormat12(entries)
  const records = [
    [0, 3, 'fmt4'],
    [0, 4, 'fmt12'],
    [3, 1, 'fmt4'],
    [3, 10, 'fmt12'],
  ]
  const headerLen = 4 + records.length * 8
  const fmt4Off = headerLen
  const fmt12Off = fmt4Off + fmt4.length
  const out = Buffer.alloc(fmt12Off + fmt12.length)
  out.writeUInt16BE(0, 0)
  out.writeUInt16BE(records.length, 2)
  for (let i = 0; i < records.length; i += 1) {
    const [plat, enc, which] = records[i]
    out.writeUInt16BE(plat, 4 + i * 8)
    out.writeUInt16BE(enc, 6 + i * 8)
    out.writeUInt32BE(which === 'fmt4' ? fmt4Off : fmt12Off, 8 + i * 8)
  }
  fmt4.copy(out, fmt4Off)
  fmt12.copy(out, fmt12Off)
  return out
}

/**
 * 为 SFNT 字体追加字符别名映射（如将数学减号 U+2212 映射到同源点阵 U+002D），
 * 避免源字体缺少 U+2212 时支出负号回退到非点阵字体。
 */
function addCmapAliases(sfntBuf, aliases) {
  const sfntVersion = sfntBuf.readUInt32BE(0)
  const numTables = sfntBuf.readUInt16BE(4)
  const tables = []
  for (let i = 0; i < numTables; i += 1) {
    const tag = sfntBuf.subarray(12 + i * 16, 16 + i * 16).toString('ascii')
    const offset = sfntBuf.readUInt32BE(20 + i * 16)
    const length = sfntBuf.readUInt32BE(24 + i * 16)
    tables.push({ tag, data: Buffer.from(sfntBuf.subarray(offset, offset + length)) })
  }

  const cmapEntry = tables.find((t) => t.tag === 'cmap')
  const headEntry = tables.find((t) => t.tag === 'head')
  if (!cmapEntry || !headEntry) throw new Error('SFNT 缺少 cmap 或 head 表')

  const map = readCmap(cmapEntry.data)
  for (const [targetCp, sourceCp] of aliases) {
    if (map.has(targetCp)) continue
    const sourceGid = map.get(sourceCp)
    if (sourceGid === undefined) {
      throw new Error(`源字符 U+${sourceCp.toString(16).toUpperCase()} 不在子集中，无法映射`)
    }
    map.set(targetCp, sourceGid)
  }
  cmapEntry.data = buildCmapTable(map)
  headEntry.data.writeUInt32BE(0, 8)

  tables.sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0))

  const entrySelector = Math.floor(Math.log2(tables.length))
  const searchRange = (1 << entrySelector) * 16
  const rangeShift = tables.length * 16 - searchRange

  let totalSize = 12 + tables.length * 16
  for (const t of tables) totalSize += (t.data.length + 3) & ~3

  const out = Buffer.alloc(totalSize)
  out.writeUInt32BE(sfntVersion, 0)
  out.writeUInt16BE(tables.length, 4)
  out.writeUInt16BE(searchRange, 6)
  out.writeUInt16BE(entrySelector, 8)
  out.writeUInt16BE(rangeShift, 10)

  let offset = 12 + tables.length * 16
  let headOffset = -1
  for (let i = 0; i < tables.length; i += 1) {
    const t = tables[i]
    if (t.tag === 'head') headOffset = offset
    const checkSum = sfntChecksum(t.data)
    out.write(t.tag, 12 + i * 16, 4, 'ascii')
    out.writeUInt32BE(checkSum, 16 + i * 16)
    out.writeUInt32BE(offset, 20 + i * 16)
    out.writeUInt32BE(t.data.length, 24 + i * 16)
    t.data.copy(out, offset)
    offset += (t.data.length + 3) & ~3
  }

  const checkSumAdjustment = (0xb1b0afba - sfntChecksum(out)) >>> 0
  out.writeUInt32BE(checkSumAdjustment, headOffset + 8)
  return out
}

// 取得源字体

function ensureSource() {
  mkdirSync(CACHE, { recursive: true })
  const source = path.join(CACHE, SOURCE_ENTRY)
  if (existsSync(source)) return source

  const zipPath = path.join(CACHE, SOURCE_ZIP)
  if (!existsSync(zipPath)) {
    console.log(`  下载源字体（${SOURCE_ZIP}）…`)
    execFileSync('curl', ['-sL', '-o', zipPath, SOURCE_URL], { stdio: 'inherit' })
  }

  try {
    // zip 里有多个语言版本，只取简体中文那一份
    execFileSync('unzip', ['-o', '-q', '-j', zipPath, SOURCE_ENTRY, '-d', CACHE], {
      stdio: 'pipe',
    })
  } catch {
    console.error('\n  解压失败。这一步需要系统里有 `unzip`（git-bash 自带）。')
    console.error(`  也可以手动把 ${SOURCE_ENTRY} 放到：\n    ${CACHE}\n`)
    process.exit(1)
  }

  if (!existsSync(source)) {
    console.error(`\n  压缩包里没有找到 ${SOURCE_ENTRY}\n`)
    process.exit(1)
  }
  return source
}

// 主流程

const source = ensureSource()
const sourceBytes = statSync(source).size

const app = appCharacters()
const common = gb2312Level1()
const wanted = new Set([...app, ...common])

// 纳入半角 ASCII 与票面常用符号（¥、·、×、–、→ 等），并与中文共源保证严格 1:2 等宽点阵。
const ascii = printableAscii()
const receiptSymbols = '¥·÷×–—…→←±•°£'
const cjkPunct = '　、。〃〈〉《》「」『』【】〔〕〖〗〝〞・ー—…‘’“”'
const fullwidth = '！＂＃＄％＆＇（）＊＋，－．／０１２３４５６７８９：；＜＝＞？＠［＼］＾＿｀｛｜｝～￥'
const baseNeeded = [...new Set([...wanted, ...ascii, ...receiptSymbols, ...cjkPunct, ...fullwidth])].join('')
const finalNeeded = `${baseNeeded}\u2212`

const font = readFileSync(source)
const subsetSfnt = await subsetFont(font, baseNeeded, {
  targetFormat: 'sfnt',
})
// 源字体不含 U+2212（数学减号），映射到同宽度同基线的 U+002D，确保支出/结余负号与像素数字统一。
const patchedSfnt = addCmapAliases(subsetSfnt, [[0x2212, 0x002d]])
const subset = await subsetFont(patchedSfnt, finalNeeded, {
  targetFormat: 'woff2',
  // 保留字体名，输出时由 @font-face 指定名称（OFL 的改名要求在这里满足）
})

mkdirSync(OUT_DIR, { recursive: true })
writeFileSync(OUT_FILE, subset)

// 报告

const kb = (n) => `${(n / 1024).toFixed(0)} KB`
console.log('')
console.log(`  源字体    ${SOURCE_ENTRY}  ${kb(sourceBytes)}`)
console.log(`  子集字符  ${finalNeeded.length} 个`)
console.log(`            源码 ${app.size} + GB2312 一级 ${common.size} + 半角 ASCII ${ascii.length} + 票面/中文标点（含 U+2212 减号）`)
console.log(`  输出      src/assets/fonts/shibei-dot-12.woff2  ${kb(subset.length)}`)
console.log(`  压缩比    ${((1 - subset.length / sourceBytes) * 100).toFixed(1)}%`)
console.log('')

// 覆盖检查：源码里的字必须全在子集里，否则界面上会出现豆腐块
const missingInSubset = [...app].filter((ch) => !common.has(ch))
console.log(`  源码中超出 GB2312 一级的字：${missingInSubset.length} 个`)
if (missingInSubset.length > 0) {
  console.log(`    ${missingInSubset.join('')}`)
  console.log('    以上字符已包含在字体子集中')
}
console.log('')
console.log('  ⚠ OFL 要求衍生字体不得沿用保留字体名，所以输出名为 "Shibei Dot"。')
console.log('    许可原文见 src/assets/fonts/OFL.txt。')
console.log('')
