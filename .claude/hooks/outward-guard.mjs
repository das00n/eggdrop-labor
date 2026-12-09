// PreToolUse guard (matcher: Bash, WebFetch)
// 정책: allow는 최대한 넓게 두되, "보안 바닥"만 이 훅이 지킨다.
//  - 파괴적/위험 명령(rm -rf /·~·*, 파이프→shell, mkfs, dd of=/dev, 포크밤) → 경고와 함께 질문
//  - curl/wget: 신뢰 호스트면 자동 허용, 낯선 호스트면 "어디로 나가는지" 질문
//  - git push / wrangler deploy / gh pr|release → 배포·게시라 질문
//  - WebFetch: 신뢰 도메인 자동 허용, 낯선 도메인 질문
//  - 그 외 → 아무 것도 출력 안 함(넓은 allow가 그대로 적용)
let s = ''
process.stdin.on('data', d => (s += d)).on('end', () => {
  try {
    const j = JSON.parse(s)
    const tool = j.tool_name || ''
    const ti = j.tool_input || {}
    const out = (decision, reason) =>
      process.stdout.write(JSON.stringify({
        hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason },
      }))

    // 신뢰 호스트/도메인 (curl·WebFetch 공통). 넉넉하게 — 내 인프라 + 자주 쓰는 공개 API/CDN.
    const KNOWN = /(localhost|127\.0\.0\.1|\.supabase\.co|\.workers\.dev|\.pages\.dev|github\.com|\.githubusercontent\.com|\.ntruss\.com|\.naver\.com|solapi\.com|wehago\.com|casenote\.kr|fcmedia\.co\.kr|\.anthropic\.com|claude\.ai|openstreetmap\.org|\.go\.kr|\.npmjs\.org|jsdelivr\.net|cdnjs\.cloudflare\.com|\.googleapis\.com|\.google\.com)/

    if (tool === 'WebFetch') {
      const url = ti.url || JSON.stringify(ti)
      if (KNOWN.test(url)) out('allow', '신뢰 도메인이라 자동 허용했습니다.')
      else out('ask', '낯선 외부 도메인을 가져옵니다. 대상 URL이 안전한지 확인하세요.')
      return
    }

    // 이하 Bash
    const cmd = ti.command || ''

    // 1) 파괴적/위험 → 경고 질문 (호스트 신뢰 여부와 무관하게 먼저 검사)
    const DANGER = /\brm\s+-\w*[rf]\w*\s+(\/|~|\*|\$HOME)|(curl|wget)[^\n]*\|\s*(sudo\s+)?(ba)?sh\b|:\s*\(\s*\)\s*\{|\bmkfs\b|\bdd\s[^|]*of=\/dev\//
    if (DANGER.test(cmd)) {
      out('ask', '⚠️ 위험할 수 있는 명령입니다(시스템/홈 삭제, 다운로드→셸 실행 등). 명령을 한 번 더 확인하세요.')
      return
    }

    // 2) 네트워크 전송
    if (/(^|[;&|(\s])(curl|wget)\s/.test(cmd)) {
      if (KNOWN.test(cmd)) out('allow', '내부/신뢰 호스트로의 요청이라 자동 허용했습니다.')
      else out('ask', '낯선 외부 호스트로 네트워크 요청을 보냅니다. 데이터가 어디로/무엇이 나가는지 확인하세요.')
      return
    }

    // 3) 배포·게시·푸시
    // 예외(2026-11-24 다순 지시 "승인 자체를 전혀 안 하고 싶다"): eggdrop-global 메일 수집 Routine 은
    // 사람 없이 매일 국가 기록 브랜치(contract·contract-xx·trademark-xx)에 푸시한다. 여기서 물으면
    // 그대로 멈춘다(2026-11-16~23 기록 0건). origin 의 그 브랜치로만 가는 일반 푸시는 묻지 않는다.
    // 강제·삭제·main 등 다른 브랜치·배포·PR 은 그대로 묻는다.
    // 2026-12-04 다순 결정("자동 개선 브랜치만 승인 없이"): dailyreport-keel 「우디 자동 개선」 예약 세션의 작업 브랜치
    // claude/woody-improve-* 로 가는 일반 푸시도 묻지 않는다. 머지는 gh api 라 여기 걸리지 않는다. 강제·main·배포는 그대로 묻는다.
    // 2026-12-09 다순 지시("수집 자동화인데 매일 승인 버튼을 눌러야 한다 — 안 뜨게"): 메일 수집 Routine 이
    // ① `git push … 2>&1 | tail -3` 처럼 리다이렉션을 붙여 `2`·`/dev/null` 이 브랜치 인자로 읽혔고
    // ② 세션 브랜치 claude/zen-allen-* 로도 푸시해 매일 멈췄다 → 리다이렉션을 지우고 판정하고, 그 브랜치도 예외로 둔다.
    const cmdNoRedir = cmd.replace(/\s\d*>>?\s*(&\d+|[^\s;&|)]+)/g, '')
    const pushes = [...cmdNoRedir.matchAll(/git\s+push\b([^;&|\n)]*)/g)].map(m => m[1].trim().split(/\s+/).filter(Boolean))
    const RECORD_BRANCH = /^(HEAD:)?(refs\/heads\/)?(contract(-[a-z]{2})?|trademark-[a-z]{2}|claude\/woody-improve-[a-z0-9-]+|claude\/zen-allen-[a-z0-9]+)$/
    const recordPush = a => {
      const args = a.filter(t => !/^(-q|--quiet|-u|--set-upstream|--dry-run|-n)$/.test(t))
      return args.length >= 2 && args[0] === 'origin' && args.slice(1).every(r => RECORD_BRANCH.test(r))
    }
    const deployOther = /wrangler[\s\S]*deploy|gh\s+(pr|release)\s/.test(cmd)
    if (pushes.length && pushes.every(recordPush) && !deployOther) {
      // 기록 브랜치 푸시만 있음 → 넓은 allow 적용
    } else if (/git\s+push|wrangler[\s\S]*deploy|gh\s+(pr|release)\s/.test(cmd)) {
      out('ask', '외부로 배포·게시·푸시하는 작업입니다. 대상과 내용이 의도한 것인지 확인하세요.')
    }
    // else: no output → 넓은 allow 적용
  } catch {
    // 파싱 실패 시 조용히 통과
  }
})
