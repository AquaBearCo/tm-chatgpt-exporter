# Differences from ChatGPT Exporter 2.44.0

`tm.js` is the supplied script. The source under the tag `upstream-2.44.0` builds to the same file, except for the two update URLs Greasy Fork adds.

| Area | Original | This fork |
|---|---|---|
| Identity | `ChatGPT Exporter`, `pionxzh` | `ChatGPT Exporter - AB Fork`, `chatgpt-exporter-ab-fork` |
| Updates | Greasy Fork | This fork's GitHub repository |
| Pages | A list of chat addresses | All of chatgpt.com except its API and login addresses |
| Libraries | Some from a CDN | All in the script |
| Language | Many, detected | English |
| Interface | Entries in ChatGPT's sidebar | One floating control outside `<body>` |
| Settings | One key per setting, a copy per menu | One validated, versioned object |
| Main JSON format | ChatGPT's object, images as Base64 | ChatGPT's object plus `_archive`, files in a ZIP |
| Files | Off by default | On by default, attachments and generated files apart |
| File name | `ChatGPT-{title}` | `ChatGPT_{export_date}_{export_time}_{chat_id}_{title}` |
| Saved in | Downloads | `chatgpt-export-ab` in the downloads, one file per chat. Downloads as a setting. |
| What is exported already | Remembered in the browser | Remembered too, and can be read from the folder |
| Spaces in titles | `_` | `-` |
| Dates in file names | Local time for some | UTC |
| Missing files | In the console | In the result, the manifest and the history |
| Rate limit in a single export | Error | Waits as the server asks, up to five times |

## Kept

The conversation API calls, the bulk queue and its rate-limit pauses, Markdown, HTML, text, screenshot, OpenAI, TavernAI and Ooba formats, folder export, import of official export files, archive and delete, and support for shared, temporary and Dot chats.

## Reasons for the main choices

- **ZIP instead of Base64 only.** Files keep their bytes and names, and need no decoding. Base64 remains as the "embed" image setting. Attachments and generated files are always separate.
- **One added key.** Everything else in `conversation.json` is what ChatGPT sent, so tools that read the original's JSON still work.
- **All of chatgpt.com.** ChatGPT changes pages without a reload. A script that is not loaded on the first page is missing on all later ones.
- **Bundled libraries.** The original did not start when the CDN was blocked. It also means that no other host is involved.
