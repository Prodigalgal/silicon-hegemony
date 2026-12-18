// Verify the normal fresh-storage Local Play entry, without accessing external services.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const url=new URL(process.env.BASE_URL??'http://127.0.0.1:5286/silicon-hegemony');
assert.equal(url.hostname,'127.0.0.1','Use an isolated local production preview');
const out=resolve(process.argv[2]??'.codex/playtest-deploy-1217/after');
await mkdir(out,{recursive:true});
const folders=['node_modules/playwright-core/.local-browsers','../silicon-hegemony/node_modules/playwright-core/.local-browsers'];
const chrome=folders.filter(existsSync).flatMap(folder=>readdirSync(folder).map(dir=>
    resolve(folder,dir,dir.startsWith('chromium_headless_shell-')?'chrome-headless-shell-win64/chrome-headless-shell.exe':'chrome-win64/chrome.exe'))).find(existsSync);
if(!chrome)process.env.PLAYWRIGHT_BROWSERS_PATH='0';
const {chromium}=await import('playwright');
const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),args:['--enable-gpu','--use-angle=d3d11','--enable-webgl','--ignore-gpu-blocklist']});

const report=[];
async function openPlay(lang,mobile) {
    const viewport=mobile?{width:390,height:844}:{width:1440,height:900};
    const context=await browser.newContext({viewport,hasTouch:mobile,serviceWorkers:'block',locale:lang==='zh'?'zh-CN':'en-US',reducedMotion:'reduce'});
    const attemptedModelRequests=[];
    await context.route('**/*',route=>{
        const request=route.request(), to=new URL(request.url());
        if(to.origin!==url.origin||to.pathname.includes('/api/')){
            if(request.method()!=='GET'||/completions|responses|models|generations/i.test(to.pathname))
                attemptedModelRequests.push({method:request.method(),path:to.pathname});
            return route.abort('blockedbyclient');
        }
        return route.continue();
    });
    await context.routeWebSocket('**/*',socket=>socket.close());
    await context.addInitScript(language=>{localStorage.setItem('SILICON_HEGEMONY_LANGUAGE',language);},lang);
    const page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(String(error)));
    const press=target=>mobile?target.tap():target.click();
    await page.goto(url.href);
    await press(page.getByTestId('start-local-btn'));
    await page.getByTestId('setup-launch-now-top-btn').waitFor();
    return {context,page,viewport,press,attemptedModelRequests,errors};
}

try {
    for(const [lang,mobile] of [['en',false],['zh',true]]) {
        const {context,page,viewport,press,attemptedModelRequests,errors}=await openPlay(lang,mobile);
        try {
            const steps=page.locator('button.sh-setup-step-pill');
            assert.equal(await steps.count(),4);
            assert.equal(await steps.nth(0).getAttribute('aria-current'),'step');
            if(mobile) {
                await press(steps.nth(1));
            } else {
                await page.getByTestId('setup-launch-now-top-btn').focus();
                await page.keyboard.press('Tab');
                assert.equal(await steps.nth(0).evaluate(node=>node===document.activeElement),true);
                await page.keyboard.press('Tab');
                assert.equal(await steps.nth(1).evaluate(node=>node===document.activeElement
                    && node.matches(':focus-visible') && getComputedStyle(node).outlineStyle==='solid'),true);
                await page.keyboard.press('Space');
            }
            assert.equal(await steps.nth(1).getAttribute('aria-current'),'step');
            const chosenNames=await page.locator('#setup-step-content input').evaluateAll(inputs=>
                inputs.map(input=>input.value).filter(value=>/^(Faction|势力) [12]$/.test(value)));
            assert.deepEqual(chosenNames,lang==='en'?['Faction 1','Faction 2']:['势力 1','势力 2']);
            if(mobile) {
                await press(steps.nth(0));
            } else {
                await page.keyboard.press('Shift+Tab');
                assert.equal(await steps.nth(0).evaluate(node=>node===document.activeElement),true);
                await page.keyboard.press('Enter');
            }
            assert.equal(await steps.nth(0).getAttribute('aria-current'),'step');
            const primitive=page.getByTestId('setup-era-primitive'),modern=page.getByTestId('setup-era-modern');
            assert.equal(await primitive.getAttribute('aria-pressed'),'true');
            assert.equal(await modern.getAttribute('aria-pressed'),'false');
            if(mobile) await press(modern);
            else { await modern.focus(); await page.keyboard.press('Space'); }
            assert.equal(await modern.getAttribute('aria-pressed'),'true');
            assert.equal(await primitive.getAttribute('aria-pressed'),'false');
            await press(page.getByTestId('setup-region-count-48'));
            await page.screenshot({path:resolve(out,lang+'-selected-era.png')});
            await press(page.getByTestId('setup-launch-now-top-btn'));
            await page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation?.ready,null,{timeout:60000});
            const readClock=()=>page.evaluate(()=>JSON.parse(window.render_map_to_text()).actionClock);
            const start=await readClock();
            assert.equal(start.source,'worker');
            await page.waitForFunction(step=>JSON.parse(window.render_map_to_text()).actionClock.steps>step+5,start.steps);
            const mode=await page.evaluate(()=>{
                const s=JSON.parse(localStorage.getItem('SILICON_HEGEMONY_CONFIG_V1'));
                return {mode:s.factionsConfig.faction_2.aiExecutionMode,llmEnabled:s.factionsConfig.faction_2.llmEnabled};
            });
            assert.deepEqual(mode,{mode:'local_rules',llmEnabled:false});
            const drawer=page.getByTestId('right-command-drawer');
            if(await drawer.getAttribute('aria-hidden')==='false') await press(drawer.getByTestId('right-drawer-collapse-btn'));
            await press(page.getByTestId('rail-tab-overview'));
            await press(drawer.getByTestId('hud-jump-resources'));
            await page.getByTestId('faction-resource-ledger').waitFor();
            await page.screenshot({path:resolve(out,lang+'-offline-ledger.png')});
            assert.deepEqual(attemptedModelRequests,[]);
            assert.deepEqual(errors,[]);
            const result={lang,viewport,navigation:mobile?'touch':'Tab/Shift+Tab/Space/Enter',chosenNames,mode,clockBefore:start,clockAfter:await readClock(),attemptedModelRequests,errors};
            console.log('fresh offline',JSON.stringify(result));
            report.push(result);
        } finally { await context.close(); }
    }

    const {context,page,press,attemptedModelRequests}=await openPlay('en',false);
    try {
        await press(page.getByText('AI Service',{exact:true}));
        const external=page.getByRole('button',{name:'API Endpoint',exact:true});
        await press(external);
        assert.equal(await external.getAttribute('aria-pressed'),'true');
        await press(page.getByTestId('setup-launch-now-top-btn'));
        await page.getByText(/Enter API Key.*Faction 2/i).waitFor();
        assert.equal(await page.getByTestId('setup-launch-now-top-btn').isVisible(),true);
        assert.deepEqual(attemptedModelRequests,[]);
        report.push({externalMode:'manual opt-in',validatedMissingCredential:true,attemptedModelRequests});
    } finally { await context.close(); }
    await writeFile(resolve(out,'first-local-launch.json'),JSON.stringify(report,null,2));
} finally { await browser.close(); }
