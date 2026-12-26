# Known limitations

- **Exports are not tested on the live chatgpt.com.** There, only loading and the control were checked, without an account. The browser tests export from a mock site with made-up conversations.
- The browser tests were last run on 2.44.1. That an import keeps the settings follows from Tampermonkey's code and was not tried out.
- Tested with Firefox and Tampermonkey on Linux only. Not tested in Chrome, on Windows or on macOS.
- The way to keep the original's data (see README) was tested by installing a build with the original's name and namespace over it, not by pasting into Tampermonkey's editor.
- Files are found through the references this script knows. A new kind of reference stays in the JSON but is not downloaded, and `status` cannot tell.
- Files that ChatGPT has deleted or that expired cannot be saved. They are listed as `failed`.
- Voice recordings are not downloaded. They are listed as `excluded`, and their transcript is in the JSON.
- Canvas documents are kept as far as the conversation contains them. Later versions stored elsewhere are not fetched.
- Conversations loaded from an official export file refer to files the script may not be able to download.
- Reasoning is exported as far as ChatGPT shows it.
- A batch is built in memory. If the browser runs short with many large files, use a smaller batch size.
- After a cancelled bulk export, the current batch is saved with what was fetched. A cancelled single export saves nothing.
- Folder export needs an API that Firefox does not have. Firefox saves ZIP files.
- The script cannot see whether Firefox finished writing a download. "Export complete" means that the file was handed to the browser.
- As in the original, images loaded for Markdown and HTML are cached in the browser's site data for 30 days.
- A screenshot depends on ChatGPT's page layout and can break when that changes.
