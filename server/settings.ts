/** 账簿全局设置接口：读取与修改记账周期起始日和每月默认总预算。 */
import type { SettingsResponse } from '../shared/contracts.ts'
import { json, parseBody, route } from './_lib/route.ts'
import { loadLedgerSettings, saveLedgerSettings } from './_lib/settings.ts'
import { settingsUpdateSchema } from './_lib/validators.ts'

export default route({
  GET: async (_req, res) => {
    const payload: SettingsResponse = { settings: await loadLedgerSettings() }
    json(res, 200, payload)
  },

  PATCH: async (req, res) => {
    const input = parseBody(req, settingsUpdateSchema)
    const payload: SettingsResponse = { settings: await saveLedgerSettings(input) }
    json(res, 200, payload)
  },
})
