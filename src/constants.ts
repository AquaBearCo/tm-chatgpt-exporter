const API_MAPPING: Record<string, string> = {
    'https://chat.openai.com': 'https://chat.openai.com/backend-api',
    'https://chatgpt.com': 'https://chatgpt.com/backend-api',
}

export const baseUrl = new URL(location.href).origin
export const apiUrl = API_MAPPING[baseUrl]

// 10 - Storage keys
export const KEY_SETTINGS = 'exporter:settings'
/** Records from before exports were tracked per format. Read only, as a starting point. */
export const KEY_EXPORTED_UPDATE_TIMES = 'exporter:exported_update_times'
export const KEY_EXPORTED_UPDATE_TIMES_BY_FORMAT = 'exporter:exported_update_times_by_format'
/** Conversations whose last export failed or was partial, by format. Holds ids and times only. */
export const KEY_FAILED_EXPORTS = 'exporter:failed_exports'
/** What is in the export folder, by conversation. Holds ids, times and a status only. */
export const KEY_FOLDER_RECORD = 'exporter:folder_record'

// 20 - Conversation list
/** Conversations per request to the list API. The export batch size is a setting. */
export const LIST_PAGE_SIZE = 100
