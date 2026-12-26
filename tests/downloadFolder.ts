import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

/** From Tampermonkey 5.5.1's default list of allowed extensions */
const ALLOWED = /\.(?:txt|pdf|json|yml|xml|csv|zip|tgz|tar|bin|png|jpe?g)$/i

/**
 * A download folder on the disk with a `GM_download` that behaves like
 * Tampermonkey 5.5.1 in Firefox: a name can have a folder in it, a taken name
 * gets a number, and some types and characters are refused.
 */
export function createDownloads() {
    const root = mkdtempSync(join(tmpdir(), 'export-downloads-'))
    const folder = join(root, 'chatgpt-export-ab')
    const calls: any[] = []
    let failure: { error: string, details?: string } | null = null
    let silent = false

    function gmDownload(options: any) {
        calls.push(options)
        let aborted = false
        void (async () => {
            const bytes = Buffer.from(await options.url.arrayBuffer())
            if (aborted || silent) return
            if (failure) return options.onerror(failure)
            if (!ALLOWED.test(options.name)) return options.onerror({ error: 'not_whitelisted' })
            // Format characters such as the joiner in some emoji
            if (/\p{Cf}/u.test(options.name)) return options.onerror({ error: 'filename must not contain illegal characters' })
            let target = join(root, options.name)
            mkdirSync(dirname(target), { recursive: true })
            for (let i = 1; existsSync(target); i++) target = join(root, options.name.replace(/(\.\w+)$/, `(${i})$1`))
            writeFileSync(target, bytes)
            options.onprogress({ loaded: bytes.length })
            options.onload({ mode: 'browser' })
        })()
        return {
            abort: () => {
                aborted = true
            },
        }
    }

    const names = () => existsSync(folder)
        ? readdirSync(folder, { withFileTypes: true }).filter(f => f.isFile()).map(f => f.name).sort()
        : []
    return {
        folder,
        calls,
        gmDownload,
        names,
        /** What a folder input gives */
        picked: (): File[] => names().map((name) => {
            const file = new File([readFileSync(join(folder, name))], name)
            Object.defineProperty(file, 'webkitRelativePath', { value: `${basename(folder)}/${name}` })
            return file
        }),
        failWith(value: typeof failure) {
            failure = value
        },
        /** Never answers, like a download that hangs */
        hang(value: boolean) {
            silent = value
        },
        remove: () => rmSync(root, { recursive: true, force: true }),
    }
}
