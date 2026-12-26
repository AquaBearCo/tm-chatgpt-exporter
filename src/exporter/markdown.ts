import JSZip from 'jszip'
import { getFileAttachmentNames, getFileAttachments, processConversation, shouldSkipMessageInExport, withImageAssets } from '../api'
import { baseUrl } from '../constants'
import { t } from '../messages'
import { getSettings } from '../settings/store'
import { transformContentReferences } from '../utils/citations'
import { getFileNameWithFormat } from '../utils/download'
import { saveFile } from '../utils/save'
import { addConversationFilesToZip, saveConversationFiles, toMarkdownUrl } from '../utils/conversationFiles'
import { runBatchExport } from '../utils/exportTarget'
import { addImageFilesToZip, extractImageFiles } from '../utils/imageFiles'
import { retryRateLimited } from '../utils/retry'
import { generateZip } from '../utils/zip'
import { protectMath } from '../utils/latex'
import { escapeMarkdownText, fromMarkdown, getPromptTitle, nestHeadings, nestHeadingsInSource, toMarkdown } from '../utils/markdown'
import { standardizeLineBreaks } from '../utils/text'
import { clockTime } from '../utils/utils'
import { transformAuthor } from '../utils/author'
import type { ApiConversation, Citation, ConversationNodeMessage, ConversationResult, SkippedFile, ThinkingContent } from '../api'
import type { ConversationFiles } from '../utils/conversationFiles'
import type { BatchContext, BatchExportResult } from '../utils/exportTarget'
import type { ExportMeta, ImageMode } from '../settings/schema'
import type { ExportControl, ExportOutcome } from './current'
import { fileWarnings, loadCurrentConversation, waitStatus } from './current'
import { getConversationSource, getMetaVariables, resolveMetaList } from './meta'

/** Omitted images skip the download, the other modes need the image data */
function loadImages<T extends ApiConversation>(conversation: T, imageMode: ImageMode, skipped: SkippedFile[]): Promise<T> {
    return imageMode === 'omit' ? Promise.resolve(conversation) : withImageAssets(conversation, skipped)
}

export async function exportToMarkdown(control: ExportControl = {}): Promise<ExportOutcome> {
    const settings = getSettings()
    const { imageMode } = settings
    const { chatId, conversation: loaded, exportedAt, warnings } = await loadCurrentConversation(control)
    const assets = new Map<string, string>()
    const skippedFiles: SkippedFile[] = []
    let rawConversation = await retryRateLimited(() => loadImages(loaded, imageMode, skippedFiles), waitStatus(control))
    if (imageMode === 'files') rawConversation = await extractImageFiles(rawConversation, assets)
    const files: ConversationFiles = new Map()
    rawConversation = await saveConversationFiles(rawConversation, files, skippedFiles, settings, control.signal)
    const conversation = processConversation(rawConversation, { enableThinking: settings.thinking, canvasLabels: t })
    const markdown = standardizeLineBreaks(conversationToMarkdown(conversation, settings.metadata ? settings.metadataFields : [], imageMode, exportedAt))

    const nameFor = (ext: string) => getFileNameWithFormat(settings.filenameFormat, ext, {
        title: loaded.title,
        chatId,
        createTime: conversation.createTime,
        updateTime: conversation.updateTime,
        exportedAt,
    })
    let fileName = nameFor('md')
    control.signal?.throwIfAborted()
    // A conversation without images or files stays a plain Markdown file
    if (assets.size === 0 && files.size === 0) {
        fileName = await saveFile(fileName, 'text/markdown', markdown, control.signal)
    }
    else {
        const zip = new JSZip()
        zip.file(fileName, markdown)
        addImageFilesToZip(zip, assets)
        addConversationFilesToZip(zip, files)
        fileName = await saveFile(nameFor('zip'), 'application/zip', await generateZip(zip), control.signal)
    }

    return { fileName, warnings: [...warnings, ...fileWarnings(skippedFiles)] }
}

export async function exportAllToMarkdown(context: BatchContext): Promise<BatchExportResult> {
    const settings = getSettings()
    const { imageMode } = settings

    return runBatchExport({
        ...context,
        extWithDot: '.md',
        kind: 'markdown',
        buildConversation: async (rawConversation) => {
            const assets = new Map<string, string>()
            const files: ConversationFiles = new Map()
            const skippedFiles: SkippedFile[] = []
            const withImages = imageMode === 'files'
                ? await extractImageFiles(rawConversation, assets)
                : rawConversation
            const prepared = await saveConversationFiles(withImages, files, skippedFiles, settings, context.signal)
            const conversation = processConversation(prepared, { enableThinking: settings.thinking, canvasLabels: t })
            const fileName = getFileNameWithFormat(context.format, 'md', {
                title: rawConversation.title,
                chatId: conversation.id,
                createTime: conversation.createTime,
                updateTime: conversation.updateTime,
                exportedAt: context.exportedAt,
            })
            return {
                fileName,
                content: conversationToMarkdown(conversation, context.metaList, imageMode, context.exportedAt),
                assets,
                files,
                skippedFiles,
            }
        },
    })
}

function conversationToMarkdown(conversation: ConversationResult, metaList: ExportMeta[] | undefined, imageMode: ImageMode, exportedAt?: Date) {
    const { id, title, conversationNodes } = conversation
    const source = getConversationSource(baseUrl, id)

    const _metaList = resolveMetaList(metaList, getMetaVariables(conversation, source, exportedAt))
        .map(([name, val]) => `${name}: ${val}`)
    const frontMatter = _metaList.length > 0
        ? `---\n${_metaList.join('\n')}\n---\n\n`
        : ''

    const {
        timestamps: enableTimestamp,
        timestampsMarkdown: timeStampMarkdown,
        timestamps24h: timeStamp24H,
        sources: enableSources,
        promptHeadings: enablePromptHeadings,
    } = getSettings()
    // Same placeholder as the text export
    const renderImage = imageMode === 'omit'
        ? () => '[image]'
        : (src: string) => `![image](${src})`

    let promptCount = 0
    const content = conversationNodes.map(({ message, thinking }) => {
        if (!message || !message.content) return null

        if (shouldSkipMessageInExport(message)) return null

        const timestamp = message?.create_time ?? ''
        const showTimestamp = enableTimestamp && timeStampMarkdown && timestamp
        let timestampHtml = ''
        if (showTimestamp) {
            const date = new Date(timestamp * 1000)
            // format: 20:12 / 08:12 PM
            const conversationTime = clockTime(date, timeStamp24H)
            timestampHtml = `<time datetime="${date.toISOString()}" title="${date.toLocaleString()}">${conversationTime}</time>\n\n`
        }

        const author = transformAuthor(message.author)
        let header = `#### ${author}:\n`
        if (enablePromptHeadings) {
            // Only prompts go into the outline, the author stays as a label
            header = `**${author}:**\n\n`
            if (message.author.role === 'user') {
                promptCount++
                const title = getPromptTitle(getPromptText(message.content))
                    || getFileAttachmentNames(message)[0]
                    || t('Prompt Heading Fallback', { n: promptCount })
                header = `# ${escapeMarkdownText(title)}\n\n${header}`
            }
        }
        const thinkingBlock = thinking ? formatThinkingMarkdown(thinking, enablePromptHeadings) : ''

        const postSteps: Array<(input: string) => string> = []
        if (message.author.role === 'assistant') {
            // Handle new-style content references (web search citations with Unicode markers)
            postSteps.push(input => transformContentReferences(input, message.metadata, {
                includeSourceList: enableSources,
                sourceListLabel: t('Sources'),
            }))
            // Handle old-style footnotes (【11†(PrintWiki)】 format)
            postSteps.push(input => transformFootNotes(input, message.metadata))
        }
        // Only message from assistant will be reformatted
        if (message.author.role === 'assistant') {
            postSteps.push((input) => {
                // Keep formulas out of the markdown round trip, which would escape them
                const { text, restore } = protectMath(input)
                const tree = fromMarkdown(text)
                // Keep the reply's own headings under the prompt heading in the outline
                if (enablePromptHeadings) nestHeadings(tree, 2)
                return restore(toMarkdown(tree, text))
            })
        }
        else if (enablePromptHeadings) {
            // Prompts and tool output are kept as written, so move only their heading markers
            postSteps.push(input => nestHeadingsInSource(input, 2))
        }
        const postProcess = (input: string) => postSteps.reduce((acc, fn) => fn(acc), input)
        const content = transformContent(message.content, message.metadata, postProcess, renderImage)
        const attachments = getFileAttachments(message)
            .map(({ name, export_path }) => export_path
                ? `- 📎 [${escapeMarkdownText(name)}](${toMarkdownUrl(export_path)})`
                : `- 📎 ${name}`)
            .join('\n')
        const attachmentsBlock = attachments ? `\n\n${attachments}` : ''

        return `${header}${timestampHtml}${thinkingBlock}${content}${attachmentsBlock}`
    }).filter(Boolean).join('\n\n')

    const markdown = `${frontMatter}# ${title}\n\n${content}`

    return markdown
}

/**
 * What the user typed or said, without images and audio
 */
function getPromptText(content: ConversationNodeMessage['content']): string {
    switch (content.content_type) {
        case 'text':
            return content.parts?.join('\n') ?? ''
        case 'multimodal_text':
            return content.parts
                ?.map((part) => {
                    if (typeof part === 'string') return part
                    if (part.content_type === 'audio_transcription') return part.text
                    return ''
                })
                .join('\n') ?? ''
        default:
            return ''
    }
}

/**
 * Transform foot notes in assistant's message
 */
function transformFootNotes(
    input: string,
    metadata: ConversationNodeMessage['metadata'],
) {
    // 【11†(PrintWiki)】
    const footNoteMarkRegex = /【(\d+)†\((.+?)\)】/g

    const citationList: Citation[] = []
    const output = input.replace(footNoteMarkRegex, (match, citeIndex, _evidenceText) => {
        const citation = metadata?.citations?.find(cite => cite.metadata?.extra?.cited_message_idx === +citeIndex)
        if (citation) {
            citationList.push(citation)
            // Use markdown caret to represent foot note ([^1])
            return `[^${citeIndex}]`
        }

        return match
    })

    const citationText = citationList.map((citation) => {
        const citeIndex = citation.metadata?.extra?.cited_message_idx ?? 1
        const citeTitle = citation.metadata?.title ?? 'No title'
        return `[^${citeIndex}]: ${citeTitle}`
    }).join('\n')

    // Foot notes are placed at the end of the conversation node, not the end of the whole document
    return `${output}\n\n${citationText}`
}

/**
 * Convert the content based on the type of message
 */
function transformContent(
    content: ConversationNodeMessage['content'],
    metadata: ConversationNodeMessage['metadata'],
    postProcess: (input: string) => string,
    renderImage: (src: string) => string,
) {
    switch (content.content_type) {
        case 'text':
            return postProcess(content.parts?.join('\n') || '')
        case 'code':
            return postProcess(`Code:\n\`\`\`\n${content.text}\n\`\`\``)
        case 'execution_output':
            if (metadata?.aggregate_result?.messages) {
                return metadata.aggregate_result.messages
                    .filter(msg => msg.message_type === 'image')
                    .map(msg => renderImage(msg.image_url))
                    .join('\n')
            }
            return postProcess(`Result:\n\`\`\`\n${content.text}\n\`\`\`` || '')
        case 'tether_quote':
            return postProcess(`> ${content.title || content.text || ''}`)
        case 'tether_browsing_code':
            return postProcess('') // TODO: implement
        case 'tether_browsing_display': {
            const metadataList = metadata?._cite_metadata?.metadata_list
            if (Array.isArray(metadataList) && metadataList.length > 0) {
                return postProcess(metadataList.map(({ title, url }) => `> [${title}](${url})`).join('\n'))
            }
            return postProcess('')
        }
        case 'multimodal_text': {
            return content.parts?.map((part) => {
                if (typeof part === 'string') return postProcess(part)
                if (part.content_type === 'image_asset_pointer') return renderImage(part.asset_pointer)
                if (part.content_type === 'audio_transcription') return `[audio] ${part.text}`
                if (part.content_type === 'audio_asset_pointer') return null
                if (part.content_type === 'real_time_user_audio_video_asset_pointer') return null
                return postProcess('[Unsupported multimodal content]')
            }).join('\n') || ''
        }
        default:
            console.warn('[Exporter] Unsupported Content:', content.content_type, content)
            return postProcess(`[Unsupported Content: ${content.content_type}]`)
    }
}

/**
 * With `nestHeadings`, headings in the thoughts move down below the prompt
 * heading, so the outline lists only prompts at the top level.
 */
function formatThinkingMarkdown(thinking: ThinkingContent, nestHeadings: boolean): string {
    const durationLabel = thinking.durationSeconds != null
        ? `Thought for ${thinking.durationSeconds} seconds`
        : 'Thinking'

    const parts: string[] = []

    if (thinking.activities?.length) {
        parts.push(thinking.activities.map(a => `- ${a}`).join('\n'))
    }

    const thoughts = thinking.thoughts
        .map(t => t.content || t.summary)
        .filter(Boolean)
        .join('\n\n')
    if (thoughts) parts.push(nestHeadings ? nestHeadingsInSource(thoughts, 2) : thoughts)

    const body = parts.join('\n\n')

    if (!body) return ''

    return `<details>\n<summary>${durationLabel}</summary>\n\n${body}\n\n</details>\n\n`
}
