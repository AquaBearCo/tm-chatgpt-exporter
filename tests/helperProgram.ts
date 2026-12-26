import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Runs helper/chatgpt_export_helper.py on an empty folder, with a `GM_xmlhttpRequest` that reaches it */
export async function startHelper() {
    const root = mkdtempSync(join(tmpdir(), 'export-helper-'))
    const folder = join(root, 'exports')
    const child = spawn('python3', ['helper/chatgpt_export_helper.py', '--folder', folder, '--port', '0'], { stdio: ['ignore', 'pipe', 'inherit'] })
    const port = await new Promise<number>((resolve, reject) => {
        child.once('error', reject)
        child.once('exit', code => reject(new Error(`The helper ended with ${code}`)))
        child.stdout.once('data', data => resolve(Number(/port (\d+)/.exec(String(data))![1])))
    })
    let reachable = true

    function gmRequest(options: any) {
        const { pathname, search } = new URL(options.url)
        const call = request({ host: '127.0.0.1', port: reachable ? port : 1, path: pathname + search, method: options.method, headers: options.headers }, (response) => {
            const parts: Buffer[] = []
            response.on('data', part => parts.push(part))
            response.on('end', () => options.onload({ status: response.statusCode, responseText: Buffer.concat(parts).toString() }))
        })
        call.on('error', () => options.onerror())
        void (async () => {
            const body = options.data ? Buffer.from(await options.data.arrayBuffer()) : undefined
            if (body) call.setHeader('Content-Length', body.length)
            call.end(body)
        })()
        return { abort: () => options.onabort() }
    }

    return {
        folder,
        gmRequest,
        setReachable(value: boolean) {
            reachable = value
        },
        stop() {
            child.removeAllListeners('exit')
            child.kill()
            rmSync(root, { recursive: true, force: true })
        },
    }
}
