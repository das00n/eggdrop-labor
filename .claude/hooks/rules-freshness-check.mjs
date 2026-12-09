// SessionStart check
// 작업 브랜치의 지침(CLAUDE.md · .claude/)이 기본 브랜치보다 옛 판이면 세션 시작 때 알린다.
// 지침은 작업 트리의 파일을 읽으므로, 브랜치가 뒤처져 있으면 main 에 새로 들어간 규칙이 세션에 안 보인다.
//
// 경위: 2026-10-30 캐나다 Kris 회신이 텍스트 서명·빈 줄 없이 나갔다. 서명·서식 규칙은 10-27·10-29 에
//   main 에 들어갔지만 세션의 작업 브랜치(claude/canada-…)가 그 이전 판이라 세션이 규칙을 몰랐다.
//
// 사용자 범위(EGGDROP_HOOK_SCOPE=user, 2026-11-12): 클라우드 설정 스크립트가 ~/.claude/settings.json 에도 등록한다.
//   레포 훅은 작업 폴더가 그 레포일 때만 걸려, 레포 여러 개를 붙인 세션(작업 폴더 /home/user)에서는 이 검사가 없었다.
//   - 작업 폴더가 레포가 아니면 바로 아래 레포들을 하나씩 검사한다(작업 폴더가 레포이고 이 훅이 레포에도 있으면 레포 쪽에 맡긴다).
//   - 관제탑이 붙어 있으면 이 컨테이너의 전역 지침(~/.claude/CLAUDE.md)·사용자 훅이 관제탑 main 의 설정 스크립트와 같은지도 본다.
//     컨테이너가 이어지는 세션은 설정 스크립트가 다시 돌지 않아 처음 판 그대로다(11-12 global 세션이 10-21 판 지침으로 메일을 보냈다).
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const USER = process.env.EGGDROP_HOOK_SCOPE === 'user'
const sh = (c, cwd) => execSync(c, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 12000 }).trim()
const isRepo = d => fs.existsSync(path.join(d, '.git'))
const notes = []
const fetched = new Set()
function defaultBranch(dir) {
  let d = 'main'
  try { d = sh('git symbolic-ref --short refs/remotes/origin/HEAD', dir).replace(/^origin\//, '') || 'main' } catch {}
  return d
}
function fetchDefault(dir, d) {
  if (fetched.has(dir)) return
  fetched.add(dir)
  try { sh(`git fetch -q origin "+refs/heads/${d}:refs/remotes/origin/${d}"`, dir) } catch {}
}
function checkRepo(dir) {
  try {
    const d = defaultBranch(dir)
    const cur = sh('git rev-parse --abbrev-ref HEAD', dir)
    if (cur === d) return
    fetchDefault(dir, d)
    // 세 점(...) = 공통 조상 이후 기본 브랜치에서만 바뀐 것. 작업 브랜치 쪽 변경은 셈하지 않는다.
    let changed = ''
    try { changed = sh(`git diff --name-only HEAD...origin/${d} -- CLAUDE.md .claude`, dir) } catch {
      changed = '(공통 조상을 못 찾음 — 얕은 클론이면 git fetch --unshallow origin 후 다시 확인)'
    }
    if (changed)
      notes.push(
        `⚠️ ${dir} 작업 브랜치(${cur})의 지침이 ${d} 보다 옛 판이다. ${d} 에서 바뀐 지침 파일:\n${changed}\n` +
          `메일 발송·문서 작성 등 작업 전에 그 레포에서 \`git merge origin/${d}\` 로 지침부터 맞추고, 바뀐 CLAUDE.md 를 다시 읽을 것. ` +
          `다순에게도 "작업 브랜치가 ${d} 지침보다 뒤처져 있어 먼저 맞췄다"고 알릴 것.`,
      )
  } catch {}
}
// 관제탑 main 의 설정 스크립트와 이 컨테이너의 전역 지침·사용자 훅 비교 (사용자 범위에서만)
function checkContainer(dirs) {
  const ct = dirs.find(d => { try { return /eggdrop-control-tower/.test(sh('git remote get-url origin', d)) } catch { return false } })
  if (!ct) return
  fetchDefault(ct, 'main')
  let script = ''
  try { script = execSync('git show origin/main:tools/mcp/naver-works-drive/cloud-setup.paste.sh', { cwd: ct, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 12000 }) } catch { return }
  // 표식은 줄 맨 앞의 것만 본다 — 설정 스크립트의 sed 명령 줄에도 같은 표식 글자가 들어 있다(11-12 첫 판의 오탐 원인).
  const block = s => { const m = /^<!-- eggdrop-dotfiles:start -->$[\s\S]*?^<!-- eggdrop-dotfiles:end -->$/m.exec(s); return m ? m[0] : null }
  const stale = []
  let claudeMd = ''
  try { claudeMd = fs.readFileSync(path.join(os.homedir(), '.claude', 'CLAUDE.md'), 'utf8') } catch {}
  const want = block(script)
  if (want && block(claudeMd) !== want) stale.push('~/.claude/CLAUDE.md(개인 전역 지침)')
  for (const name of ['outward-guard', 'workspace-guard', 'mail-format-guard', 'rules-freshness-check']) {
    let canon = ''
    try { canon = execSync(`git show origin/main:.claude/hooks/${name}.mjs`, { cwd: ct, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 12000 }) } catch { continue }
    let mine = ''
    try { mine = fs.readFileSync(path.join(os.homedir(), '.eggdrop', 'hooks', `${name}.mjs`), 'utf8') } catch {}
    if (mine.trimEnd() !== canon.trimEnd()) stale.push(`~/.eggdrop/hooks/${name}.mjs`)
  }
  if (stale.length)
    notes.push(
      `⚠️ 이 컨테이너의 전역 지침·사용자 훅이 관제탑 main 의 설정 스크립트보다 옛 판이다: ${stale.join(' · ')}\n` +
        `작업 전에 갱신할 것: \`git -C ${ct} show origin/main:tools/mcp/naver-works-drive/cloud-setup.paste.sh | sed -n '/^# >>> eggdrop-user-hooks/,$p' | bash\` ` +
        `→ ~/.claude/CLAUDE.md 를 다시 읽고 그 규칙을 따른다(훅은 다음 세션 시작부터 바뀐다). ` +
        `새로 뜬 컨테이너인데도 이 경고가 나오면 환경 Setup script 가 옛 판이다 — 다순에게 관제탑 main 의 cloud-setup.paste.sh 를 다시 붙여넣어 달라고 할 것.`,
    )
}
try {
  const cwd = process.cwd()
  if (isRepo(cwd)) {
    if (!USER || !fs.existsSync(path.join(cwd, '.claude', 'hooks', 'rules-freshness-check.mjs'))) checkRepo(cwd)
    if (USER) checkContainer([cwd])
  } else if (USER) {
    let subs = []
    try { subs = fs.readdirSync(cwd).map(n => path.join(cwd, n)).filter(d => { try { return fs.statSync(d).isDirectory() && isRepo(d) } catch { return false } }) } catch {}
    subs.slice(0, 8).forEach(checkRepo)
    checkContainer(subs)
  }
  if (notes.length)
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: notes.join('\n\n') } }))
} catch {}
