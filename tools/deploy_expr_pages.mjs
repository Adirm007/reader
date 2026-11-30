#!/usr/bin/env node
/**
 * 将本地 assets/ui/expr/ 打包并增量发布到 Cloudflare Pages（默认项目名：reader-expr）。
 *
 * 用法（在仓库根目录）：
 *   node tools/deploy_expr_pages.mjs                    校验、装配并部署到 https://reader-expr.pages.dev/
 *   node tools/deploy_expr_pages.mjs --prepare-only     仅生成发布目录（含 _headers、health.json），不上传
 *   node tools/deploy_expr_pages.mjs --verify           部署完成后自动请求线上地址核验 CORS 与缓存头
 *   node tools/deploy_expr_pages.mjs --project <name>   指定 Pages 项目名（默认 reader-expr）
 *   node tools/deploy_expr_pages.mjs --root <dir>       指定仓库根目录（供测试或外部目录使用）
 *   node tools/deploy_expr_pages.mjs --out <dir>        指定输出装配目录（默认 <root>/.runtime/expr-pages-dist）
 *
 * 鉴权（二选一，均不写入仓库）：
 *   1. 首次运行 `npx wrangler login` 在浏览器授权一次（推荐，本机持久生效）
 *   2. 设置环境变量 CLOUDFLARE_API_TOKEN（需要 Account -> Cloudflare Pages: Edit 权限）
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const THEMES = ['cafe', 'summer', 'ink'];
const KINDS = ['standing', 'avatar'];
const MAX_PAGES_FILES = 20000;
const MAX_SINGLE_FILE_BYTES = 25 * 1024 * 1024;
const DEFAULT_PROJECT = 'reader-expr';
const DEFAULT_BRANCH = 'main';

// Cloudflare Pages _headers 规则：每条路径模式最多只能有一个 `*`，多段动态路径使用命名占位符 `:theme/:outfit`。
export const PAGES_HEADERS = [
  '/*',
  '  Access-Control-Allow-Origin: *',
  '  Access-Control-Allow-Methods: GET, HEAD, OPTIONS',
  '  X-Content-Type-Options: nosniff',
  '',
  '/assets/ui/expr/:theme/:outfit/standing/*',
  '  Cache-Control: public, max-age=31536000, immutable',
  '',
  '/assets/ui/expr/:theme/:outfit/avatar/*',
  '  Cache-Control: public, max-age=31536000, immutable',
  '',
  '/assets/ui/expr/:theme/:outfit/manifest.json',
  '  Cache-Control: public, max-age=300, must-revalidate',
  '',
].join('\n');

const INDEX_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="robots" content="noindex,nofollow">
  <title>Reader Expression Assets</title>
</head>
<body style="font-family:system-ui,-apple-system,sans-serif;padding:2rem;color:#333;line-height:1.6">
  <h1>Reader Expression Assets</h1>
  <p>Static asset mirror for Reader expression sprites (<code>/assets/ui/expr/{theme}/{appearance}/</code>).</p>
  <p>Status endpoint: <a href="/health.json">/health.json</a></p>
</body>
</html>
`;

function linkOrCopy(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  try {
    fs.linkSync(src, dst);
  } catch {
    fs.copyFileSync(src, dst);
  }
}

export function prepareExprPages({ root, outDir, project = DEFAULT_PROJECT, skipCheck = false, python = process.env.PYTHON || 'python' }) {
  const absRoot = path.resolve(root);
  const absOut = path.resolve(outDir || path.join(absRoot, '.runtime', 'expr-pages-dist'));
  const exprRoot = path.join(absRoot, 'assets', 'ui', 'expr');

  if (!skipCheck && fs.existsSync(exprRoot)) {
    const exporter = path.join(absRoot, 'tools', 'export_expr_assets.py');
    if (fs.existsSync(exporter)) {
      const check = spawnSync(python, [exporter, '--root', absRoot, '--check'], { encoding: 'utf8' });
      if (check.status !== 0) {
        throw new Error(
          `export_expr_assets.py --check 未通过，请先运行 python tools/export_expr_assets.py 整理文件名与清单。\n${check.stderr || check.stdout || ''}`.trim()
        );
      }
    }
  }

  fs.rmSync(absOut, { recursive: true, force: true });
  fs.mkdirSync(absOut, { recursive: true });

  fs.writeFileSync(path.join(absOut, '_headers'), PAGES_HEADERS, 'utf8');
  fs.writeFileSync(path.join(absOut, 'index.html'), INDEX_HTML, 'utf8');

  const summary = {
    service: project,
    status: 'ready',
    layout: 'assets/ui/expr/{theme}/{appearance}/{standing|avatar}/',
    outfits: 0,
    standing: 0,
    avatar: 0,
    files: 3, // _headers + index.html + health.json
    totalBytes: 0,
    themes: {},
    updatedAt: new Date().toISOString(),
  };

  if (fs.existsSync(exprRoot)) {
    for (const theme of THEMES) {
      const themeDir = path.join(exprRoot, theme);
      if (!fs.existsSync(themeDir) || !fs.statSync(themeDir).isDirectory()) continue;
      for (const outfit of fs.readdirSync(themeDir).sort()) {
        if (outfit.startsWith('.')) continue;
        const outfitDir = path.join(themeDir, outfit);
        if (!fs.statSync(outfitDir).isDirectory()) continue;
        const manifestPath = path.join(outfitDir, 'manifest.json');
        if (!fs.existsSync(manifestPath)) continue;

        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (manifest.schema !== 1 || manifest.theme !== theme || manifest.appearance !== outfit) {
          throw new Error(`manifest.json 校验失败：${manifestPath}`);
        }

        const dstOutfit = path.join(absOut, 'assets', 'ui', 'expr', theme, outfit);
        const dstManifest = path.join(dstOutfit, 'manifest.json');
        linkOrCopy(manifestPath, dstManifest);
        summary.files += 1;
        summary.totalBytes += fs.statSync(manifestPath).size;

        let outfitStanding = 0;
        let outfitAvatar = 0;
        for (const kind of KINDS) {
          const table = manifest[kind] || {};
          for (const file of Object.values(table)) {
            if (typeof file !== 'string' || file.includes('/') || file.includes('\\') || file.includes('..')) {
              throw new Error(`非法文件名：${theme}/${outfit}/${kind}/${file}`);
            }
            const srcFile = path.join(outfitDir, kind, file);
            if (!fs.existsSync(srcFile)) {
              throw new Error(`manifest.json 引用了不存在的文件：${srcFile}`);
            }
            const stat = fs.statSync(srcFile);
            if (stat.size > MAX_SINGLE_FILE_BYTES) {
              throw new Error(`文件超过 Cloudflare Pages 25 MiB 单文件限制：${srcFile} (${stat.size} bytes)`);
            }
            linkOrCopy(srcFile, path.join(dstOutfit, kind, file));
            summary.files += 1;
            summary.totalBytes += stat.size;
            if (kind === 'standing') outfitStanding += 1;
            else outfitAvatar += 1;
          }
        }

        summary.outfits += 1;
        summary.standing += outfitStanding;
        summary.avatar += outfitAvatar;
        (summary.themes[theme] ||= {})[outfit] = { standing: outfitStanding, avatar: outfitAvatar };
      }
    }
  }

  if (summary.files > MAX_PAGES_FILES) {
    throw new Error(`文件总数 ${summary.files} 超过 Cloudflare Pages Free 计划 ${MAX_PAGES_FILES} 文件上限`);
  }

  fs.writeFileSync(path.join(absOut, 'health.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
  return { outDir: absOut, summary };
}

async function verifyLive(project) {
  const base = `https://${project}.pages.dev`;
  const res = await fetch(`${base}/health.json`, { cache: 'no-store' });
  const cors = res.headers.get('access-control-allow-origin');
  const body = res.ok ? await res.json() : null;
  if (!res.ok) throw new Error(`线上探针失败：${base}/health.json 返回 HTTP ${res.status}`);
  if (cors !== '*') throw new Error(`CORS 头不符：期望 "*"，实际 ${JSON.stringify(cors)}`);
  return { url: `${base}/health.json`, status: res.status, cors, body };
}

function parseArgs(argv) {
  const opts = {
    root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
    outDir: null,
    project: DEFAULT_PROJECT,
    branch: DEFAULT_BRANCH,
    prepareOnly: false,
    skipCheck: false,
    verify: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--prepare-only') opts.prepareOnly = true;
    else if (a === '--skip-check') opts.skipCheck = true;
    else if (a === '--verify') opts.verify = true;
    else if (a === '--project') opts.project = argv[++i];
    else if (a === '--branch') opts.branch = argv[++i];
    else if (a === '--root') opts.root = argv[++i];
    else if (a === '--out') opts.outDir = argv[++i];
    else if (a === '-h' || a === '--help') {
      console.log('Usage: node tools/deploy_expr_pages.mjs [--prepare-only] [--verify] [--skip-check] [--project reader-expr] [--branch main] [--root <dir>] [--out <dir>]');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${a}`);
    }
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { outDir, summary } = prepareExprPages(opts);
  console.log(JSON.stringify({ prepared: outDir, summary }, null, 2));
  if (opts.prepareOnly) return;

  const args = [
    '--yes', 'wrangler', 'pages', 'deploy', outDir,
    '--project-name', opts.project,
    '--branch', opts.branch,
    '--commit-dirty=true',
  ];
  const npxCli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js');
  const run = fs.existsSync(npxCli)
    ? spawnSync(process.execPath, [npxCli, ...args], { stdio: 'inherit' })
    : spawnSync('npx', args, { stdio: 'inherit' });
  if (run.error) {
    throw run.error;
  }
  if (run.status !== 0) {
    console.error('\n部署失败。若尚未登录 Cloudflare，请先运行一次：npx wrangler login');
    process.exit(run.status || 1);
  }
  if (opts.verify) {
    const check = await verifyLive(opts.project);
    console.log('\n线上核验通过：', JSON.stringify(check, null, 2));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err?.message || err);
    process.exit(1);
  });
}
