const { _electron } = require('playwright');
const { execFileSync } = require('node:child_process');
(async () => {
  for (const mode of ['shown', 'hidden']) for (let i = 0; i < 3; i++) {
    const a = await _electron.launch({ args: [__dirname + '/main.cjs'], env: { ...process.env, MODE: mode } });
    const p = await a.firstWindow();
    const t = Date.now(); const log = [];
    const at = (s) => log.push(`${Date.now() - t}ms ${s}`);
    p.on('dialog', (d) => { at('dialog'); d.accept().then(() => at('accepted'), (e) => at('accept-error ' + e)); });
    const timer = setTimeout(() => { console.log(mode, i, log.join(' / ')); try { console.log(execFileSync(__dirname + '/hang.sh', [`mini-${mode}-${i}`, String(a.process().pid)], { encoding: 'utf8' })); } catch (e) { console.log(String(e)); } }, 12000);
    await p.click('button', { timeout: 20000 }).then(() => at('clicked'), (e) => at('click-error ' + String(e).slice(0, 80)));
    clearTimeout(timer);
    console.log('RESULT mini', mode, i, log.join(' / '));
    a.process().kill('SIGKILL');
  }
  process.exit(0);
})();
