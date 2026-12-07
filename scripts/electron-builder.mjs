// electron-builder を、署名の証明書を選んでから動かす（npm run dist・release から使う）。
// 証明書は、次の順に、キーチェーンにある（コード署名として有効な）ものを使う。どれで署名したかは、最初に表示する。
// 1. Apple の「Developer ID Application」。配布用。要件が Team ID で決まるので、証明書を更新しても同じアプリとして扱われる
// 2. 自己署名の証明書「tanacode Code Signing」。手元で、ビルドしても許可（フォルダ・通知など）を残したいとき
// 3. どちらも無ければ ad-hoc（ビルドごとに別のアプリとして扱われる）
// 仕組みと証明書の作り方は CONTRIBUTING.md の「署名」。
// --require を付けたら（配布用のビルド）、Developer ID Application・Developer ID Installer の証明書と、公証の API キーの
// 環境変数（APPLE_API_KEY・APPLE_API_KEY_ID・APPLE_API_ISSUER）がそろっていなければ失敗にし、アプリと pkg を公証して staple する。
// --check を付けたら、証明書を確かめるだけで終わる。ほかの引数は、そのまま electron-builder に渡す
import { execFileSync, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SELF_SIGNED_NAME = 'tanacode Code Signing';
const NOTARY_ENV = ['APPLE_API_KEY', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER'];
const args = process.argv.slice(2);
const required = args.includes('--require');
const checkOnly = args.includes('--check');
const builderArgs = args.filter((arg) => arg !== '--require' && arg !== '--check');

// キーチェーンにある証明書の一覧（SHA-1 と名前）。-v を付けないと、信頼されていないものも出る。
// policy は、アプリの署名なら codesigning、pkg の署名（Developer ID Installer。コード署名の用途ではない）なら basic
function identities(valid, policy = 'codesigning') {
  if (process.platform !== 'darwin') return [];
  try {
    const out = execFileSync('security', ['find-identity', ...(valid ? ['-v'] : []), '-p', policy], { encoding: 'utf8' });
    return [...out.matchAll(/^\s*\d+\) ([0-9A-F]{40}) "(.+)"/gm)].map(([, hash, name]) => ({ hash, name }));
  } catch {
    return [];
  }
}

// 名前で選ぶ。Developer ID は「Developer ID Application: 名前 (TEAMID)」の形。複数あれば最初のもの
function pick(list, test) {
  return list.find(({ name }) => test(name)) ?? null;
}
const isDeveloperId = (kind) => (name) => new RegExp(`^Developer ID ${kind}: .+ \\([A-Z0-9]{10}\\)$`).test(name);
const isSelfSigned = (name) => name === SELF_SIGNED_NAME;

const valid = identities(true);
const application = pick(valid, isDeveloperId('Application'));
const installer = pick(identities(true, 'basic'), isDeveloperId('Installer'));
const selfSigned = pick(valid, isSelfSigned);

function fail(message) {
  console.error(`署名できません: ${message}（CONTRIBUTING.md の「署名」を見てください）`);
  process.exit(1);
}

if (required) {
  if (!application) fail('証明書「Developer ID Application」がキーチェーンにありません');
  if (!installer) fail('証明書「Developer ID Installer」がキーチェーンにありません（pkg の署名に使います）');
  const missing = NOTARY_ENV.filter((name) => !process.env[name]);
  if (missing.length > 0) fail(`公証の API キーの環境変数（${missing.join('・')}）がありません`);
}

const signer = application ?? selfSigned;
if (application) {
  console.log(`署名: ${application.name}（${application.hash}）`);
  if (installer) console.log(`pkg の署名: ${installer.name}（${installer.hash}）`);
} else if (selfSigned) {
  console.log(`署名: ${SELF_SIGNED_NAME}（${selfSigned.hash}）`);
} else {
  const reason = pick(identities(false), isSelfSigned)
    ? `証明書「${SELF_SIGNED_NAME}」はありますが、コード署名として信頼されていません`
    : `Developer ID の証明書も、証明書「${SELF_SIGNED_NAME}」もキーチェーンにありません`;
  console.warn(`署名: ad-hoc（${reason}。ビルドごとに別のアプリとして扱われます）`);
}
if (required) console.log('公証: する（アプリと pkg を Apple に送り、通ったら staple します）');
if (checkOnly) process.exit(0);

// Electron は、npm install では本体（node_modules/electron/dist）を取り込まず、初めて使うときに取り込む。
// 本体と一緒にあるライセンス（LICENSE・LICENSES.chromium.html）を .app に入れるので（package.json の extraResources）、
// 先に取り込んでおく。取り込み済みなら何もしない（CI のように、npm ci のすぐあとにビルドすると、無いまま作ってしまう）
const installed = spawnSync(process.execPath, [join(root, 'node_modules/electron/install.js')], { stdio: 'inherit' });
if (installed.status !== 0) process.exit(installed.status ?? 1);

// identity の "-" は ad-hoc。証明書は、名前の重なりを避けて SHA-1 で指す。
// 公証は package.json で切ってあり、--require のときだけ入れる（手元に APPLE_API_KEY などがあっても、ふだんのビルドでは送らない）
const signArgs = [`-c.mac.identity=${signer?.hash ?? '-'}`];
if (required) signArgs.push(`-c.pkg.identity=${installer.hash}`, '-c.mac.notarize=true');
const result = spawnSync(join(root, 'node_modules/.bin/electron-builder'), [...builderArgs, ...signArgs], { stdio: 'inherit' });
process.exit(result.status ?? 1);
