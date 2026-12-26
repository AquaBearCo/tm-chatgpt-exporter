import { mkdirSync, mkdtempSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Builder, By, until } from 'selenium-webdriver'
import firefox from 'selenium-webdriver/firefox.js'

// 10 - Locations, see setup.sh
export const DIR = resolve(process.env.BROWSER_TEST_DIR ?? '.browser-test')
const TM_ID = 'firefox@tampermonkey.net'
export const TM_UUID = '3c1b8a52-6f0e-4d0c-9a55-1f1c2f0e7a11'

// 20 - A profile is a directory, so a test can quit Firefox and start it again on the same data
export function createProfile() {
    const root = mkdtempSync(join(DIR, 'run-'))
    const profile = join(root, 'profile')
    const downloads = join(root, 'downloads')
    mkdirSync(profile)
    mkdirSync(downloads)
    return { root, profile, downloads, installed: false }
}

// 30 - Start Firefox with Tampermonkey behind the mock proxy
export async function startFirefox(profile, proxyPort) {
    const options = new firefox.Options()
        .setBinary(join(DIR, 'firefox/firefox'))
        .addArguments('-profile', profile.profile, '--width=1400', '--height=900')
        .setPreference('network.proxy.type', 1)
        .setPreference('network.proxy.ssl', '127.0.0.1')
        .setPreference('network.proxy.ssl_port', proxyPort)
        .setPreference('network.proxy.http', '127.0.0.1')
        .setPreference('network.proxy.http_port', proxyPort)
        .setPreference('network.proxy.no_proxies_on', '')
        // Or a test would write into the real folder of a helper that runs on this computer
        .setPreference('network.proxy.allow_hijacking_localhost', true)
        .setPreference('browser.download.folderList', 2)
        .setPreference('browser.download.dir', profile.downloads)
        .setPreference('browser.download.useDownloadDir', true)
        .setPreference('browser.download.always_ask_before_handling_new_types', false)
        .setPreference('browser.helperApps.neverAsk.saveToDisk', 'application/json,application/zip,text/markdown,text/html')
        .setPreference('extensions.webextensions.uuids', JSON.stringify({ [TM_ID]: TM_UUID }))
        .setPreference('extensions.update.enabled', false)
        .setPreference('datareporting.policy.dataSubmissionEnabled', false)
        .setPreference('devtools.console.stdout.content', true)
    if (!process.env.HEADED) options.addArguments('-headless')
    options.setAcceptInsecureCerts(true)

    // Tampermonkey's own pages count as privileged, so WebDriver needs system access to press Install
    const service = new firefox.ServiceBuilder(join(DIR, 'geckodriver')).addArguments('--allow-system-access')
    if (process.env.FX_LOG) service.setStdio('inherit')
    const driver = await new Builder().forBrowser('firefox').setFirefoxOptions(options).setFirefoxService(service).build()
    await driver.manage().setTimeouts({ script: 60_000, pageLoad: 30_000 })
    if (!profile.installed) {
        await driver.installAddon(join(DIR, 'tampermonkey.xpi'), false)
        profile.installed = true
        await driver.sleep(2500)
    }
    return driver
}

// 40 - Import a package the way a user does: Utilities > Import from file, press Import
export async function importPackage(driver, path) {
    await driver.switchTo().newWindow('tab')
    const utilities = await driver.getWindowHandle()
    await driver.get(`moz-extension://${TM_UUID}/options.html#nav=utils`)
    const file = await driver.wait(until.elementLocated(By.css('input[type="file"]')), 20_000)
    await file.sendKeys(resolve(path))
    await driver.wait(async () => {
        for (const h of await driver.getAllWindowHandles()) {
            await driver.switchTo().window(h)
            if ((await driver.getCurrentUrl()).includes('ask.html')) return true
        }
        return false
    }, 20_000, 'Tampermonkey did not open its import page')
    const button = await driver.wait(until.elementLocated(By.css('input.import[value="Import"]')), 20_000)
    const text = await driver.executeScript('return document.body.innerText')
    await button.click()
    await driver.sleep(2000)
    for (const h of await driver.getAllWindowHandles()) {
        await driver.switchTo().window(h)
        if (h === utilities || (await driver.getCurrentUrl()).includes('ask.html')) await driver.close()
    }
    await driver.switchTo().window((await driver.getAllWindowHandles())[0])
    return text
}

// 50 - Install a userscript the way a user does: open its URL, press Install
export async function installScript(driver, name) {
    const before = await driver.getWindowHandle()
    // Tampermonkey cancels the navigation, which the driver would wait out
    await driver.manage().setTimeouts({ pageLoad: 3000 })
    try {
        await driver.get(`https://chatgpt.com/install/${name}`)
    }
    catch { /* expected */ }
    await driver.manage().setTimeouts({ pageLoad: 30_000 })
    const handle = await driver.wait(async () => {
        for (const h of await driver.getAllWindowHandles()) {
            await driver.switchTo().window(h)
            if ((await driver.getCurrentUrl()).includes('ask.html')) return h
        }
        return false
    }, 20_000, 'Tampermonkey did not open its install page')
    const button = await driver.wait(until.elementLocated(By.css('input.install, .install[type="button"], input[value="Install"], input[value="Update"], input[value="Reinstall"], input[value="Overwrite"]')), 20_000)
    const label = await button.getAttribute('value')
    await button.click()
    await driver.sleep(1500)
    if ((await driver.getAllWindowHandles()).includes(handle) && handle !== before) {
        await driver.switchTo().window(handle)
        await driver.close()
    }
    await driver.switchTo().window((await driver.getAllWindowHandles())[0])
    return label
}
