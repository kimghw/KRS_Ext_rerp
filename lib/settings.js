/* 설정 기본값 / 로드 / 저장 */
(function (g) {
  const PICKS_REV = 3;   // claimHelper.quickPicks 기본 목록 개정 번호 — 1: 연구인력 지원비 추가 · 2·3: 첨부 파일 종류 기본 = 인보이스·거래명세서·공문·기타, 지출 내용마다 서류(셋째 값) (2026-11-04, migrate)
  const MONTHS_REV = 1;  // 사용일자 조회 시작(monthsBack) 기본값 개정 번호 — 1: 6개월 → 3개월 (2026-11-26, migrate MIG-12). DEFAULTS 에는 두지 않는다(저장분에 없으면 옛 기본값으로 봄)
  const OLD_KINDS = ['거래명세서|견적서|수강증|강의내용|수료증', '인보이스|공문'];   // 옛 attachKinds 기본값(0.8.5 ~ 2026-11-04 낮, 그날 잠깐의 rev 2) — 이제 지출 내용(expenseUses 셋째 값)에 따라 붙음
  const DEFAULTS = {
    eclassPanel: true,                // eClass 홈에 패널 표시 (끄면 툴바 아이콘 팝업으로만 봄. content/eclass.js)
    panelMode: 'inline',              // 'inline'(eClass 본문에 삽입) | 'float'(우측 상단 띄우기)
    actionPopup: false,               // 툴바 아이콘 클릭 시 열 곳: false 사이드 패널(기본, 0.8.5) | true 팝업 창 (같은 popup/popup.html, background.js applySidePanel → action.setPopup · sidePanel.setPanelBehavior)
    teamsNotes: true,                 // 사이드 패널·팝업 창·탭 제목 줄의 Teams (나) 아이콘 — 누르면 지금 탭 옆에 Teams 웹의 나와의 채팅 (kr_ext_workspace 와 같음, 2026-11-05)
    accountRule: true,               // 발급 카드의 계좌번호가 과제 계좌(지출계좌)와 같은 카드만 그 과제의 카드로 인정
    cardOverrides: {},                // { [과제번호]: { include: [카드숫자...], exclude: [카드숫자...] } } 계좌 규칙 재정의
    showShared: false,                // 어느 과제에도 귀속되지 않은(공용) 카드 내역 표시 여부
    cardFilterMode: 'all',            // 'all' | 'specific'
    selectedCards: [],                // 모니터링 카드 선택(숫자만, 전체 번호)
    cardFilterList: [],               // 직접 입력한 카드번호 뒷자리 목록 (예: "5678", "0000-5678")
    cardNames: {},                    // 카드 별명 { [카드번호 숫자(전체 또는 뒷자리)]: '별명' } - 패널에서 뒤 8자리 대신 표시
    monthsBack: 3,                    // 사용일자 조회 시작: N개월 전 (2026-11-26 6 → 3, 사용자 "3개월 지난 것은 안보이게" — 옛 기본값 6 저장분은 migrate 가 monthsRev 로 한 번 바꿈)
    monthsForward: 1,                 // 사용일자 조회 종료: N개월 후
    hideZeroProjects: false,          // 미청구 0건 과제 숨김
    budgetItemInclude: {},            // 과제집행비율 비목별 포함 여부 { [비목명]: true(포함) | false(제외) } - 설정 페이지 목록에서 선택
    budgetExcludeDefault: ['인건비', '연구수당', '간접비'],   // 명시적으로 고르지 않은 비목의 기본값: 이름에 이 단어가 들어가면 제외, 아니면 포함
    planAutoFull: true,               // 과제집행비율 예상 비용: 이름에 인건비·간접비가 들어간 비목은 남은 예산잔액을 모두 쓸 것으로 보아 예상 잔액 0 (lib/plan.js itemPlan, 2026-12-02)
    projectStatusKeyword: '진행',     // 과제 진행상태명(PROG_STS_NM)에 이 문자열이 포함된 과제만 (비우면 전체)
    excludedProjects: [],             // 설정에서 제외한 과제번호 목록 (새 과제는 기본 포함)
    apprLineAuto: true,               // 약칭 결재선 자동 생성: 결의서 신청 때 과제 약칭과 같은 이름의 결재선이 없으면 기본 결재선 + 과제책임자(위임전결 자리)로 R&D ERP 결재선관리에 만들어 씀. 이미 있는 결재선은 그대로 (background.js apprLineMake, 2026-12-02 사용자 "결재선 자동 생성하도록 해줘")
    apprLineDefault: '',              // 기본 결재선 이름 — 과제별 결재선(apprRules[].line)도 약칭과 같은 이름의 결재선도 없을 때. 비우면 결재선관리의 첫 결재선. 과제책임자는 신청자가 책임자가 아니면 늘 맨 앞에 넣음 (2026-12-02 사용자 "기본은 과제담당,과제책임자,팀장, 행정담당")
    apprOrderDefault: [],             // 기본 결재 차례 [{ t: 'lead'|'team'|'user'|'base'(바탕 결재선의 결재자 한 사람 — name, off), … }] — 과제 차례(apprRules[].order)를 정하지 않은 과제(새 과제 포함)가 씀. 비면 과제책임자 → 팀장(소장·원장이면 팀장 → 과제책임자) (2026-12-02 사용자 "기본 결재선 도 선택해서 새로운 과제 가 들어 오면 기본 결재선을 우선 사용하도록")
    apprRules: {},                    // 과제별 위임전결 { [과제번호]: { lead: 'last'(과제책임자가 소장·원장 — 팀장 → 과제책임자; 없으면 과제책임자 → 팀장), line: 'R&D ERP 결재선관리의 결재선 이름'(없으면 약칭과 같은 이름 → 기본 결재선) } }
                                      //   결의서 신청(기본결재선 "일반")이 씀 (lib/appr-line.js choose · withLead, 2026-12-02 사용자 "설정에서 과제 별로 위임전결 설정하고 약칭으로 저장 …" · "과제책임자-팀장-(과제책임자가 소장 또는 원장인 경우)")
    onlyMyProjects: true,             // 참여인력에 본인이 있는 과제만 (사번을 알 수 있을 때만 적용)
    myEmpNo: '',                      // 본인 학번/사번 (비우면 R&D ERP 방문 시 자동 감지값 사용)
    myName: '',                       // 본인 이름 (사번을 모를 때 참여인력 이름으로 대조. 동명이인이면 사번을 골라야 함)
    maxProjects: 30,                  // 조회할 과제 최대 수 (내 참여 과제만 보기를 끈 경우에만 적용. 참여 과제는 모두 표시)
    refreshMinutes: 10,               // 캐시 유지 / 자동 새로고침 주기(분)
    autoRefresh: true,
    gitAutoReload: true,              // 제목 줄 git 아이콘으로 GitHub 에서 받은 것에 확장 파일이 있으면 확장을 저절로 다시 불러옴(청구서 작성 중이면 끝난 뒤 — background.js gitReloadSoon). 끄면 받기 완료 ✓·알림 줄을 눌러야 반영 (2026-11-27 사용자 "그 기능을 여기 옵션에 선택할 수 있도록")
    rndUrl: 'https://rnd.krs.co.kr/jsp/rderp/main/sso_login_krs_view.jsp?SSO_PAGE_GB=A',   // R&D ERP 열기 — eClass 홈 rERP 아이콘과 같은 SSO 진입 페이지(레이아웃에 SYS_LOGIN=Y POST). 레이아웃을 GET 으로 바로 열면 ERP 자체 비밀번호 변경 창이 뜰 수 있음 (MIG-09)
    rndAutoLogin: true,               // R&D ERP 세션이 풀려 조회가 "로그인 필요"로 끝나면 eClass SSO(loginCheck → sso_login_krs.jct → rderp_layoutMain.act)로 백그라운드에서 다시 로그인한 뒤 한 번 더 조회
                                      //   (background.js rndAutoLogin · lib/rnd-api.js ssoLogin). eClass 에 로그인돼 있어야 하고 탭은 열지 않음. eClass 도 풀려 있으면 "eClass 로그인 필요"로 안내
    prjPicker: true,                  // R&D ERP 과제 화면(과제정보·과제예산신청·참여인력신청·회의사전신청·청구서 등)의 과제책임자/과제명 칸 앞에 내 참여 과제 드롭다운 표시 (content/rnd-prjpick.js)
    prjLink: true,                    // 과제 화면 사이 연계: 한 화면(드롭다운·팝업·메인화면)에서 정한 과제를 드롭다운이 붙은 다른 화면이 보이게 될 때 이어 적용 (청구 화면은 비어 있을 때만, content/rnd-prjpick.js)
    hidePwChange: true,               // R&D ERP 에 들어갈 때 가운데 뜨는 ERP 의 "비밀번호 변경" 층(기존·신규·확인 비밀번호 + [변경]) 숨기기 (content/rnd-pwhide.js) — KR 은 eClass SSO 로 들어가 ERP 비밀번호를 쓰지 않음
    plus: {                           // 공유 (Plus) — SharePoint(OneDrive) 의 공유 폴더 아래 **과제마다 폴더 하나**(이름: 별칭 → Job Id → rERP 과제번호)를 두고 그 안의 연차 파일(<n>차년도.json — 과제 정보·예산 줄·참여인력·연구내용·변경이력)과
                                      //   예상 비용 파일(예상비용.json — 연차에 걸치는 항목이 두 파일에 걸치지 않게 과제 폴더에 하나)을 같은 과제 사람들과 나누는 선택 기능 (0.8.7, 2026-10-18 사용자 지정 "onedrive 에 업무/shared 안에 과제별로 .. 약칭으로 없으면 jobid 없으면 임시번호 …
                                      //   년차별로 1개 파일이고 1개 파일에서 변경사항이랑 다 관리" · "참여연구원들에게 공유할 수 있게 설정까지" · "예상지출도 다 들어 가겠지? 이건 별도 파일에서 해도 되긴하는데").
                                      //   브라우저의 SharePoint 로그인 쿠키만 쓴다 — MCP 서버·Graph·Entra 로그인·원노트는 0.8.7 에서 모두 걷어 냄 ("mcp 없이 grph api 하지 않고 브라우저 토큰으로 하라고"). 저장소 접근 lib/sp-store.js · 문서 lib/prjdoc.js · 차례 lib/prjdoc-sync.js · 배선 background.js shareSync
      enabled: false,
      folder: '',                     // 밑폴더(base) 주소. 비우면 **내 OneDrive 의 문서/업무/shared**(KRX_SP.resolveMyFolder 가 driveHost 의 /_api/v2.0/me/drive 로 찾아 storage.local.shareFolder 에 캐시, 두 단 모두 없으면 만듦).
                                      //   동료 폴더(동료가 자동 공유해 준 것)는 보통 비워 두어도 "나와 공유" 에서 저절로 찾는다(discover). 팀 사이트나 동료의 base 를 직접 쓰려면 그 주소를 여기에. 받는 모양: 폴더 주소(https://<테넌트>-my.sharepoint.com/personal/<u>/Documents/업무/shared ·
                                      //   https://<테넌트>.sharepoint.com/sites/<x>/Shared Documents/<폴더>, 퍼센트 인코딩 가능) · 문서함 보기 주소(…/onedrive.aspx?id=… · …/Forms/AllItems.aspx?id=…) · 공유 링크(https://…sharepoint.com/:f:/… — redirect 를 따라가 id= 에서)
      driveHost: 'https://krclass-my.sharepoint.com',   // 내 OneDrive 를 찾는 호스트(folder 가 비었을 때) — 설정 페이지에 칸은 없고 기본값 그대로
      researchSync: true,             // 연구내용(연구개발계획서 기록) 공유 (0.8.7): 연차 파일의 research 칸과 기록 id(과제명 키#차년도)마다 — 판·넣은 시각이 새로운 쪽 (lib/research-sync.js merge)
      staffSync: true,                // 사업비(참여연구원 참여율·지급액 계획 · 예산 줄) 공유 (0.8.7): 연차 파일의 staff·budget 칸과 연차마다 — 수정 시각이 새로운 쪽, 지운 연차는 묘비로 (lib/staff-sync.js merge)
      planSync: true,                 // 예상 비용 공유: 패널·팝업을 열 때, 항목을 바꾼 4초 뒤, 자동 갱신 알람 때 (background.js shareSync). 예상비용.json 의 plan 칸과 항목 id 마다 — 마지막 수정 시각이 새로운 쪽, 삭제는 묘비 (lib/plan-sync.js merge)
      changesSync: true,              // 변경이력 공유 (0.8.7): 사업비 관리에서 예산 줄·참여인력·기간·별칭을 고칠 때 남기는 한 줄(storage.local.shareChanges — lib/staff-ui.js)을 연차 파일의 changes 칸과 — 덧붙이기만(id 합집합, 최대 500). KRS WORKSPACE 의 변경이력과 같은 모양
      sitesSync: true,                // 자주 사용 가맹점 공유 (2026-10-22 사용자 "shared/common 아래 두면 어떨까" · "동료와도 합침"): 밑폴더/common/가맹점.json 에 내 가맹점(아이디·비밀번호·로그인해 둔 Chrome·마지막 결과·개선점 빼고)을 쓰고, 나와 공유된 동료의 같은 파일을 읽어 가맹점마다 나중에 고친 쪽으로 합침 (lib/sites-sync.js · lib/fetch-sites.js mergeShared). common 폴더는 참여인력에게 읽기로 공유(shareWith)
      discover: true,                 // 나와 공유된 과제 폴더 자동 찾기: 동기화 때 "나와 공유"(/_api/v2.0/me/drive/sharedWithMe) 의 폴더 가운데 내 참여 과제의 연차 파일이 든 것을 대상에 넣는다 — 동료가 자동 공유해 주면 주소를 받아 붙일 일이 없다
      shareWith: 'participants',      // 과제 폴더를 새로 만들 때 참여연구원에게 자동 공유(편집): 'participants' | 'none'. 참여인력(rtask_0008_t03_01_r001)의 이름을 사람 찾기로 풀어 폴더를 공유한다 — 동명이인(ambiguous)·못 찾은 이름(notFound)은 설정 페이지에서 직접
      projectSync: true,              // 과제별 공유 켜기 (2026-10-22 사용자 "common … 이것도 따로"): 끄면 과제 폴더(연차 파일·예상비용.json)는 맞추지 않고 전체 공유(common/가맹점.json — sitesSync)만. enabled 는 둘을 묶는 SharePoint 공유 사용
      scope: 'all',                   // 공유할 과제 (2026-10-22 사용자 "과제별로 공유할때는 공유설정에 전체/과제별"): 'all' = 참여 과제 모두(로컬 자료가 있거나 나와 공유된 내 과제 포함) · 'pick' = projects 에 고른 과제만.
                                      //   고르지 않은 과제는 폴더를 만들지도 읽지도 쓰지도 않는다(있던 폴더·파일은 그대로). 가맹점 파일(common/가맹점.json)은 과제와 상관없이 sitesSync 로 — 고른 과제가 없어도 돈다
      projects: [],                   // scope 'pick' 일 때 공유할 rERP 과제번호 — 설정 › 공유 (Plus) › 공유할 과제의 체크 (sharesProject · sharePick)
      sitesScope: 'all',              // 가맹점 파일(common)을 공유할 과제 (2026-10-22 사용자 "이거 과제별로 공유할 수 있게"): 'all' = 참여 과제 모두의 참여인력 · 'pick' = sitesProjects 에 고른 과제의 참여인력만에게 common 폴더를 읽기로 공유(자동 공유 · [동료에게 공유]).
                                      //   내 가맹점 파일 쓰기와 동료 파일 받기는 고른 과제와 상관없이 그대로, 이미 한 공유는 거두지 않는다(OneDrive 에서 직접) — sitesPick
      sitesProjects: []               // sitesScope 'pick' 일 때 가맹점을 공유할 rERP 과제번호 — 설정 › 공유 (Plus) › 전체 공유 › 공유할 과제의 체크
    },
                                      //   고르면 과제 검색 팝업 없이 바로 적용(rnd-hook.js prjPick), 돋보기 조회는 그대로. 메인화면에서 연 과제도 드롭다운·입력란(과제명)에 반영
    teams: {                          // 팀즈 MCP (0.8.9 — 2026-10-20 사용자 "각기 보내는 건 mcp teams 로 하고 연결 안 되면 못 쓰는 거고"): 이 PC 의 KR_MS365_mcp teams 서버(Streamable HTTP)로 참여연구원 자료 요청의 팀즈 글을 창 없이 보냄(lib/teams-mcp.js — 상태 storage.local.teamsStatus). 연결이 안 되면 딥 링크(새 탭)만
      mcpUrl: 'http://localhost:5003/mcp',  // 이 PC 만(localhost · 127.0.0.1). 설정 페이지 › LLM 설정 › 팀즈 MCP
      template: ''                          // 팀즈 글 템플릿(600자) — 비면 lib/collect.js TEMPLATE. 자리표 {과제} {별칭} {과제명} {과제번호} {연차} {기간} {시작} {끝} {항목} {양식} {보낸사람}(KRX_COLLECT.PLACEHOLDERS), 빈 줄은 문단 띄우기. 요청마다 탭의 팀즈 글 칸이 비어 있을 때 이 템플릿을 채운 글이 기본 글
    },
    help: {                           // Help Chat — 툴바 팝업의 한 줄 요청을 이 PC 의 Help 서버(help-server/server.js)가 Claude Code CLI(Opus 5.5)로 처리해 확장 코드를 고침 (popup/help.js)
      enabled: true,                  // 끄면 팝업의 Help Chat 줄을 숨김
      url: 'http://127.0.0.1:8106',   // Help 서버 주소 (이 PC 만: localhost · 127.0.0.1). 서버 포트는 환경 변수 KRX_HELP_PORT
      autoStart: true,                // 서버가 없으면 자동 실행 (2026-11-27, background.js helpAutoStart — 브릿지 실행기 native/install.ps1 을 한 번 등록해 둬야 함)
      autoPick: true,                 // 청구 준비 자동 분류 (0.8.5): 서버가 연결돼 있으면 Claude 가 청구종류와 첨부 파일 종류를 골라 줌 (lib/prep-ai.js → 서버 POST /classify). 사용자가 고른 값은 바꾸지 않음
      autoPtcl: true,                 // 자동 분류 때 청구내역(적요)이 비어 있으면 Claude 가 한 줄을 씀 — 첨부 파일 내용 + 과제 연구개발계획서(연구내용). 사용자가 적은 글은 바꾸지 않음 (autoPick 이 켜져 있어야 함)
      ptclGuide: '',                  // 청구내역 작성 안내 (Claude 에 그대로 줌, 300자 — 예: "[과제 약칭] 품목(기간) - 용도" 형식)
      api: {                          // Claude API (0.8.6, lib/claude-api.js): Anthropic API 키(storage.local.claudeApiKey — 이 settings 에는 넣지 않음)로 자동 분류·청구내역 작성을 api.anthropic.com 에 직접. Help Chat·찾아오기는 서버로만
        use: 'auto',                  //   설정 페이지 맨 위 "Claude 연결 방식": 'auto' Claude CLI(Help 서버) — 없거나 실패할 때만 API · 'always' Claude API(키만, 서버 없음) · 'off' CLI 만(API 안 씀)
        model: 'claude-opus-5-5'      //   기본 Opus 5.5 (2026-10-21 사용자 "기본은 opus 5.5로"; 그 전엔 서버의 빠른 모델과 같은 Haiku 5.5). 설정 페이지에서 Fable 5.1 · Sonnet 5.5 · Haiku 5.5 도 고름 — 고르면 바로 저장
      },
      fetchDocs: {                    // 종류별 필요 서류 (증빙 찾아오기): 가맹점 등록의 종류(lib/fetch-sites.js KINDS)마다 갖춰야 할 첨부 서류 이름. 등록한 가맹점이 "종류 기본"이면 찾아오기가 이 서류를 찾고(이미 있는 종류는 빼고),
        lecture: ['강의내용', '견적서', '수강증'],   //   청구 준비 줄에 "필요 서류" 체크(첨부 파일 종류로 맞춤)를 보인다. 가맹점마다 따로 고를 수도 있음(fetchSites[].docs)
        subscription: ['거래명세서'],
        other: ['거래명세서']
      },
      subAuto: true,                  // 구독 자동 청구 (2026-11-19, lib/sub-auto.js): "자주 사용" 의 구독 가맹점 거래가 같은 과제의 지난 청구와 금액 ±20% 안이면 찾아오기 → 지난번 청구종류·청구내역 → 작성+신청까지 자동 (찾아오기가 꺼져 있으면 같이 꺼짐)
      fetchFrom: 'site-outlook',      // 증빙을 찾는 순서 (2026-12-30 사용자 "기본이 서비스앱에서 찾는거고 그 다음 없으면 outlook 메일"): 'site-outlook' · 'site-gmail' = 서비스 사이트 먼저, 없으면 그 메일(웹) · 'outlook' · 'gmail' = 메일 먼저, 없으면 사이트 · 'site' = 사이트에서만. 2026-12-02 의 fetchMail(메일 먼저)을 대신함 (site-fetch/prompt.js)
      fetch: true                     // 증빙 찾아오기 (0.8.5): 청구 준비 줄의 [찾아오기]·[자주 사용 등록] — "자주 사용" 가맹점 사이트에서 서버(POST /fetch → 저장소의 site-fetch/)가 Claude 로 거래명세서 등을 찾아 첨부 (lib/prep-fetch.js, 등록 목록은 storage.local.fetchSites)
    },
    scan: {                           // 스캔 파일 이름 바꾸기 (2026-12-22 사용자 "D:\OneDrive - 한국선급\FBKR_SCAN 이 경로에서 … 근무시간중 한시간 간격으로 확인해서 새로운 스캔파일을 읽고 앞에 3페이지정도만 읽고 파일이름을 변경" · "설정에 스캔 탭"):
                                      //   확장은 이 PC 의 파일을 못 다루므로 Help 서버(help-server/scan.js — GET /scan · POST /scan/run)가 한다. 언제 부를지는 background.js scanTick(알람 scanTick), 규칙은 lib/scan-core.js
      enabled: false,                 // 켜면 근무시간(days · start~end) 안에서 intervalMin 마다 서버에 확인을 맡김. 설정 › 스캔 [지금 확인]은 꺼져 있어도·근무시간 밖이어도 됨
      folder: '',                     // 스캔 폴더 — 비우면 이 PC 의 회사 OneDrive(%OneDriveCommercial%) 아래 FBKR_SCAN (이 PC: D:\OneDrive - 한국선급\FBKR_SCAN). 설정은 PC 사이에 동기화되므로 비워 두거나 %OneDriveCommercial%\… 로 쓰면 PC 마다 맞음
      intervalMin: 60,                // 확인 간격(분, 15~480)
      days: [1, 2, 3, 4, 5],          // 근무 요일 (0 일 ~ 6 토)
      start: '09:00', end: '18:00',   // 근무시간 (끝 시각 전까지)
      guide: '',                      // 이름 규칙(400자 — Claude 에 그대로). 비면 lib/scan-core.js GUIDE: YYYYMMDD_문서종류_발행처·상대방_핵심내용
      pattern: '',                    // 새 스캔 파일로 볼 이름(정규식). 비면 스캐너 이름 14자리 날짜·시각(lib/scan-core.js RAW_PATTERN) — 이름을 바꾼 파일은 다시 보지 않는다
      max: 10                         // 한 번에 바꿀 최대 파일 수 (나머지는 다음 확인 때)
    },
    claimHelper: {                    // R&D ERP 청구서(카드) 화면의 청구내역 폼 입력 도우미 (content/rnd-claim.js)
      enabled: true,                  // 끄면 아래 기능 모두 사용 안 함
      defaultBudget: '연구활동비',      // 예산(비목) 선택이 비어 있을 때 채울 항목명 (비우면 채우지 않음)
      defaultRcms: '본예산',            // RCMS 부가정보 > 사용금액구분이 비어 있을 때 채울 항목명 (비우면 채우지 않음)
      dragDrop: true,                 // 첨부문서 칸에 파일 드래그 앤 드롭
      meetingPlace: '부산광역시 강서구',   // 청구종류 회의비(17)일 때 RCMS 부가정보의 회의장소(도/시, 화면 필수값)가 비어 있으면 채울 지역 이름 (시/도 + 구/군, 비우면 채우지 않음)
      attachKinds: ['인보이스', '거래명세서', '공문', '기타'],   // 청구 준비 첨부 파일(캡처·끌어다 놓은 파일·찾아온 서류)마다 고르는 "무슨 파일인지" 목록 중 늘 보이는 것 (0.8.5; 2026-11-04 사용자 "기본적으로 인보이스, 공문은 포함 … 다른건 지출 내용에 따라" · "거래명세서는 기본적으로 … 기타도"). 기타는 늘 목록 끝
                                      //   그 밖의 종류는 고른 지출 내용(아래 expenseUses 셋째 값)에서, 지출 내용을 안 골랐으면 모든 지출 내용의 서류가 더해짐(attachKindsFor). 고르면 파일 이름이 "<종류>_…" 로 바뀌어 그 이름으로 ERP 에 첨부됨 (lib/prep-store.js setFileKind). 다 비우면 고르는 칸을 숨김
      quickPicks: [                   // "청구" 소제목 옆 세목 빠른 선택 버튼: "표시이름=세목 목록의 항목명(또는 일부)=청구종류 코드(또는 이름)=종류(식비|다과)".
        '연구실 운영비=연구실운영비',   //   항목명을 생략하면 표시이름으로 찾고, 청구종류를 적으면 세목이 그 항목으로 바뀔 때 "(83) …" 처럼 코드가 맞는 청구종류를 고른다.
        '회의비=회의비=17',           //   넷째 값(식비|다과)은 회의록 팝업의 "회의비(식비) 청구여부"와 금액 칸(식비 A / 다과 B)을 정하고, 식비면 패널에 참석자 카드가 붙는다 (content/rnd-meeting.js)
        '식사비=회의비=17=식비',
        '다과비=회의비=17=다과',
        '클라우드 사용비=클라우드',
        '외부전문가 활용비=외부 전문기술=83',
        '소프트웨어 활용비=소프트웨어',
        '연구인력 지원비=연구인력 지원비',   //   컨퍼런스·학회·세미나 참가(등록비), 교육·온라인 강의 수강 (2026-11-04 사용자 — 아래 expenseUses 가 지출 내용 select 와 Claude 자동 분류의 용도로 쓰임). ERP 세세목 이름 그대로(지출현황 실측)
        '연구활동비 기타비용=기타비용'
      ],
      expenseUses: [                  // 청구 준비 카드의 "지출 내용" 목록: "지출 내용=청구종류(위 quickPicks 표시이름)=서류, 서류(선택 — 이 지출의 첨부 파일 종류, 위 attachKinds 에 더해짐)". 고르면 그 청구종류(세세목)가 들어간다(lib/prep-store.js setUse). Claude 자동 분류에도
        '학회·컨퍼런스·세미나 등록비=연구인력 지원비',   //   청구종류마다 "용도: …" 로 붙는다(lib/prep-ai.js). 기본값은 2026-11-04 진행 과제 84개 지출현황에서 본 세세목 관행 (2026-11-04 사용자 "지출 내용을 선택하면 세세목이 반영")
        '교육·온라인 강의 수강료=연구인력 지원비=견적서, 수강증, 강의내용, 수료증',   //   강의 서류 = 증빙 찾아오기의 강의 필요 서류(help.fetchDocs) + 수료증
        '학회 연회비·입회비=연구인력 지원비',
        '야근·휴일 식대=연구인력 지원비',
        '회의 다과=다과비',
        '회의 식사=식사비',
        'AI 구독(ChatGPT·Claude·Gemini 등)=연구실 운영비',   //   다른 과제 다수 관행(27과제 443건 연구실운영비) — 2026-11-04 사용자 "AI 만 연구실운영비"
        '소프트웨어 구독(MATLAB 등)=소프트웨어 활용비',      //   2026-11-04 사용자 "Matlab 등은 소프트웨어 활용비 … 소프트웨어구독만 소프트웨어 활용비"
        '클라우드 사용료(Azure 등)=클라우드 사용비',
        '사무용품·전산 소모품=연구실 운영비',
        '전문가 자문=외부전문가 활용비',
        '인쇄·제본=연구활동비 기타비용',
        '표준·규격 문서 구매=연구활동비 기타비용=구매품, 견적서',   //   2026-11-04 사용자 "표준규격할땐 구매품, 견적서, 공문"(공문은 attachKinds)
        '논문 투고료·영문 교정=연구활동비 기타비용',
        '정산 수수료=연구활동비 기타비용'
      ]
      // picksRev: 기본 목록 개정 번호(PICKS_REV) — DEFAULTS 에는 두지 않는다(저장분에 없으면 옛 목록이라 migrate 가 새 항목을 끼워 넣고 번호를 적음, 설정 페이지가 저장할 때 같이 적어 사용자가 지운 항목이 다시 생기지 않게)
    },
    hr: {                             // HR System(hr.krs.co.kr) 급여명세서 API 수집 → 패널 "급여·연구수당" 구역 (lib/hr-api.js, content/hr-pay.js)
      enabled: true,                  // 끄면 수집도 표시도 하지 않음
      url: 'https://eclass.krs.co.kr/eClassVer4/External/SSOMessage',   // 패널·팝업의 HR System 열기 링크, 자동 로그인 때 쓰는 주소.
                                      //   eClass 홈 메뉴 HR › Main Page 가 여는 SSO 중계 페이지("SSO Redirect")로, 인라인 JS 가 hr.krs.co.kr/sso-proc?UID&SID 로 이동해 HR 세션을 만든다.
                                      //   hr.krs.co.kr/ 를 직접 열면 로그아웃 상태에서는 SSO 없이 본문 없는 403 이라 자동 로그인이 안 됨 (2026-09-25 확인)
      autoLogin: true,                // 로그인이 풀려 있으면 위 주소로 SSO 자동 로그인 뒤 다시 읽기: 백그라운드에서 중계 페이지 → sso-proc 를 받아 보고, 안 되면 비활성 탭으로 열어 기다림 (background.js hrAutoLogin)
      baseItem: '기본연봉',            // 지급내역(소득명)에서 기본연봉 항목명
      researchItem: '연구수당지급',     // 지급내역(소득명)에서 연구수당 항목명 (올해 1월부터 합계)
      grade: '',                      // 직급 (P1~P4). 비우면 HR 직원 정보(gradeCode)에서 자동 감지한 값 사용
      gradeRates: { P1: 18, P2: 20, P3: 22, P4: 24 }   // 연구수당 한도(%) = 연 기본연봉(월 기본연봉 × 12) × 직급 비율
    },
    rcms: {                           // RCMS(www.rcms.go.kr, 범부처 연구비통합관리시스템) 열기 링크 + ID 로그인 자동 입력 (background.js openRcms · rcmsLogin, content/rcms.js)
      url: 'https://www.rcms.go.kr/index.do',   // 패널·팝업의 RCMS 열기 링크
      autoLogin: true                 // ID·비밀번호(설정 페이지에서 입력, storage.local.rcmsCred — 동기화되는 이 settings 에는 넣지 않음)가 있으면 로그인 화면의 ID 로그인 칸을 채우고,
                                      //   RCMS 열기로 연 탭에서는 로그아웃 상태일 때 로그인 화면으로 가서 로그인 버튼까지 한 번 누름. 2차 인증(SMS·인증앱)은 사용자가 직접
    },
    unapproved: {
      serviceId: 'rmain_0002_01_r006', // 미승인내역 건수 (메인화면 setPendingStatusCount 와 동일). refreshMinutes 마다 자동 갱신
      input: '{}',                    // 서비스 입력 JSON
      fields: { temp: 'TEMP_SAVE_CNT', supplement: 'SUPPLEMENT_CNT', apply: 'APPLY_CNT', purchase: 'BUY_REQ_CNT' }  // 응답 필드명
    },
    adv: {
      usefacSeqNo: '10',
      projectsService: 'rcomm_0009_01_r001',                              // 과제 검색 팝업(과제책임자/과제명)과 동일
      projectsInput: '{"SEARCH_NM":"","SEARCH_GB":"10","GUBUN":"A","PRJ_AUTH":""}',   // SEARCH_GB 진행상태 코드(10 진행, '' 전체 — 전체는 500건에서 잘림), PRJ_AUTH 과제권한(1 본인, 2 담당, 9 전체)
      projectsFallbackService: 'rmain_0005_01_r001',                      // 종료 90일 이내 진행과제 (대체 경로)
      cardsService: 'rtask_0008_t05_01_r001',
      cardsInput: '{"SEARCH_GB":"1","CARD_DATE_GBN":"1"}',
      issuedService: 'rtask_0008_t01_01_r002',  // 과제카드발급내역
      accountsService: 'rtask_0010_02_r003',    // 과제정보 > 기본정보 > 과제관리계좌
      expenseAcctDivCd: '',                     // 지출계좌 계좌구분 코드 (비우면 등록된 모든 계좌와 대조)
      participantsService: 'rtask_0008_t03_01_r001',            // 과제정보 > 참여인력
      participantsInput: '{"SEARCH_NM":"","SEARCH_GB":"1"}',    // 참여구분 0:전체 1:계속 2:종료
      budgetService: 'rcomm_0041_01_r004',                      // 과제정보 > 자금현황 > 비목별 잔액 (예산기준 10:과제예산)
      budgetInput: '{"REQ_CNT":"-1","RES_CD":"","PROC_TYP_CD":"","INCLUDE_TAX":"Y"}',  // RES_CD 비우면 전체 재원
      budgetBaseService: 'rcomm_0041_01_r006',                  // 예산기준 20:본예산 과제의 비목별 잔액 (BIZSECTION_CD, BGT_YEAR 필요)
      projectDetailService: 'rcomm_0102_01_r001'                // 과제 상세 (BGT_STD_CD 예산기준, BIZSECTION_CD, TOT_DIR_AMT/TOT_STD_AMT)
    }
  };
  function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }
  /* 공유 폴더 칸의 값이 0.8.7 v1(2026-10-18 낮)의 기본 밑폴더 — 내 OneDrive 의 /personal/<u>/Documents/RERP — 주소인가. 폴더 주소와 문서함 보기 주소(onedrive.aspx?id=) 모두, 퍼센트 인코딩·끝 / 허용. 팀 사이트·다른 이름은 아님 */
  function isV1Base(folder) {
    const s = String(folder || '').trim();
    if (!s) return false;
    let u;
    try { u = new URL(s); } catch (e) { return false; }
    if (!/-my\.sharepoint\.com$/i.test(u.hostname)) return false;
    let p = /\.aspx$/i.test(u.pathname) ? (u.searchParams.get('id') || '') : u.pathname;
    try { p = decodeURIComponent(p); } catch (e) { /* 그대로 본다 */ }
    return /^\/personal\/[^/]+\/Documents\/RERP\/?$/i.test(p);
  }
  function merge(base, over) {
    const out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
    if (!isObj(over)) return out;
    for (const k of Object.keys(over)) {
      out[k] = (isObj(base[k]) && isObj(over[k])) ? merge(base[k], over[k]) : over[k];
    }
    return out;
  }
  /* 이전 버전 기본값이 저장돼 있으면 새 기본값으로 교체 */
  function migrate(s) {
    const adv = s.adv || {};
    if (adv.projectsService === 'rmain_0005_01_r001' && (adv.projectsInput || '') === '{"SEARCH_GB":"D"}') {
      adv.projectsService = DEFAULTS.adv.projectsService;
      adv.projectsInput = DEFAULTS.adv.projectsInput;
    }
    // 이전 기본값(진행상태 전체 조회)은 서버가 500건에서 잘라 진행 과제가 빠질 수 있어 진행(10)만 조회하는 새 기본값으로
    if ((adv.projectsInput || '') === '{"SEARCH_NM":"","SEARCH_GB":"","GUBUN":"A","PRJ_AUTH":""}') adv.projectsInput = DEFAULTS.adv.projectsInput;
    // 2026-12-30: 찾는 곳 fetchMail(기본 Gmail 먼저) → fetchFrom(기본 사이트 먼저, 없으면 Outlook). 저장할 때 기본값까지 써 두므로 메일 값은 옮기지 않고 버리고, '사이트에서만'(빈 값)만 옮긴다
    if (s.help && 'fetchMail' in s.help) { if (s.help.fetchMail === '') s.help.fetchFrom = 'site'; delete s.help.fetchMail; }
    // 이전 버전의 제외 키워드 목록(budgetExcludeItems) → 기본 제외 키워드로 이전
    if (Array.isArray(s.budgetExcludeItems)) { s.budgetExcludeDefault = s.budgetExcludeItems; delete s.budgetExcludeItems; }
    // 미승인내역 서비스가 비어 있으면(이전 버전은 사용자가 직접 찾아 넣어야 했음) 기본 서비스로 채움
    if (!s.unapproved || !String(s.unapproved.serviceId || '').trim()) {
      s.unapproved = Object.assign({}, DEFAULTS.unapproved, { fields: Object.assign({}, DEFAULTS.unapproved.fields) });
    }
    // 0.8.1: 보완요청 클릭 링크(linkUrl, 기본값이 메인화면이라 보완요청 건으로 못 갔음)는 없앰 — 보완요청 결의서를 조회해 그 화면을 연다 (rnd-api fetchSupplements · render supplementLink)
    if (s.unapproved) delete s.unapproved.linkUrl;
    // 0.8.4 의 actionSidePanel(기본 꺼짐 = 팝업)은 0.8.5 에서 actionPopup(기본 꺼짐 = 사이드 패널)으로 바뀜 — 저장할 때 기본값까지 통째로 써서 false 가 남아 있을 수 있으므로 옮기지 않고 버린다
    delete s.actionSidePanel;
    // 0.8.7 공유 (Plus) 가 원노트에서 SharePoint 폴더의 과제별 JSON 파일로 바뀜 (2026-10-18) — 원노트·MCP·Entra 때의 설정은 조용히 버린다:
    //   0.8.0 개발 중의 sectionId/sectionLabel/planPageUrl · 0.8.0~0.8.6 의 onenoteMcpUrl/sectionName/notebookId/notebookLabel · 0.8.7 개발 중의 connect/graph. enabled 의 뜻("공유 (Plus)")과 planSync·researchSync·staffSync 는 그대로.
    //   folder 는 늘 문자열(다듬기는 쓰는 쪽), driveHost 는 비어 있으면 기본값. v2(과제별 폴더·연차 파일, 2026-10-18 저녁)의 shareWith 는 'participants' | 'none' 만, discover · changesSync 는 참/거짓(그 밖의 값은 기본값)
    if (s.plus) {
      for (const k of ['sectionId', 'sectionLabel', 'planPageUrl', 'connect', 'graph', 'onenoteMcpUrl', 'sectionName', 'notebookId', 'notebookLabel']) delete s.plus[k];
      s.plus.folder = typeof s.plus.folder === 'string' ? s.plus.folder : '';
      // v1(2026-10-18 낮, 문서/RERP 의 <과제번호>.json) 때 공유 폴더 칸에 내 OneDrive 의 문서/RERP 주소를 적어 두었으면 비운다(= 기본 문서/업무/shared) — v2 의 자동 발견(나와 공유)은 경로 끝이 shared · shared/<이름> 인 폴더만
      //   과제 폴더로 보므로 RERP 아래에 만든 과제 폴더는 참여연구원에게 자동 공유돼도 상대 쪽에서 영영 찾히지 않는다(2026-10-18 검토). 팀 사이트·다른 이름의 폴더는 사용자가 고른 것이라 그대로
      if (isV1Base(s.plus.folder)) s.plus.folder = '';
      if (typeof s.plus.driveHost !== 'string' || !s.plus.driveHost.trim()) s.plus.driveHost = DEFAULTS.plus.driveHost;
      if (!['participants', 'none'].includes(s.plus.shareWith)) s.plus.shareWith = DEFAULTS.plus.shareWith;
      for (const k of ['discover', 'changesSync', 'sitesSync', 'projectSync']) if (typeof s.plus[k] !== 'boolean') s.plus[k] = DEFAULTS.plus[k];
      const prjList = (v) => Array.from(new Set((Array.isArray(v) ? v : []).map((x) => String(x == null ? '' : x).trim()).filter(Boolean)));   // 늘 새 배열(DEFAULTS 를 같이 쓰지 않게)
      for (const [sk, pk] of [['scope', 'projects'], ['sitesScope', 'sitesProjects']]) {   // 공유할 과제(과제별 공유 · 가맹점) — 그 밖의 값은 전체
        if (!['all', 'pick'].includes(s.plus[sk])) s.plus[sk] = DEFAULTS.plus[sk];
        s.plus[pk] = prjList(s.plus[pk]);
      }
    }
    // 0.8.5 개발 중의 첨부 파일 종류 기본값(교육내용)을 증빙 찾아오기 서류 이름(수강증·강의내용)에 맞춘 새 기본값으로 — 그대로 저장돼 있을 때만
    if (s.claimHelper && Array.isArray(s.claimHelper.attachKinds) && s.claimHelper.attachKinds.join('|') === '거래명세서|교육내용|수료증') s.claimHelper.attachKinds = DEFAULTS.claimHelper.attachKinds.slice();
    // 0.8.5 개발 중의 기본값(견적서 없음)이 그대로면 종류별 필요 서류(강의 = 강의내용·견적서·수강증)의 견적서를 고를 수 있게 새 기본값으로
    if (s.claimHelper && Array.isArray(s.claimHelper.attachKinds) && s.claimHelper.attachKinds.join('|') === '거래명세서|수강증|강의내용|수료증') s.claimHelper.attachKinds = DEFAULTS.claimHelper.attachKinds.slice();
    // 이전 기본값(HR 루트 주소)은 로그아웃 상태에서 403 이라 자동 로그인이 안 됨 → eClass SSO 중계 주소로
    if (s.hr && /^https?:\/\/hr\.krs\.co\.kr\/?$/i.test(String(s.hr.url || '').trim())) s.hr.url = DEFAULTS.hr.url;
    // 이전 기본값(레이아웃 rderp_layoutMain.act 를 GET)은 SSO_IN=N 으로 그려져 ERP 자체 비밀번호가 초기값이거나 6개월이 지난 계정에 비밀번호 변경 창이 뜸 → SSO 진입 페이지로 (2026-10-23)
    if (/^https?:\/\/rnd\.krs\.co\.kr\/rderp_layoutMain\.act\/?$/i.test(String(s.rndUrl || '').trim())) s.rndUrl = DEFAULTS.rndUrl;
    // 0.7.2: 회의비 세목 빠른 선택에 식사비(식비)·다과비(다과) 항목 추가 — 사용자가 목록을 바꿨더라도 회의비(17) 항목이 있고 종류(넷째 값) 항목이 하나도 없으면 그 뒤에 끼워 넣는다
    if (s.claimHelper && Array.isArray(s.claimHelper.quickPicks)) {
      const qp = s.claimHelper.quickPicks;
      const hasKind = qp.some((l) => /^[^=#]+=[^=]*=[^=]*=\s*(식비|다과)\s*$/.test(String(l || '')));
      const at = qp.findIndex((l) => /^[^=#]+=[^=]*=\s*17\s*$/.test(String(l || '')));
      if (!hasKind && at >= 0) qp.splice(at + 1, 0, '식사비=회의비=17=식비', '다과비=회의비=17=다과');
    }
    // picksRev 1 (2026-11-04): 연구인력 지원비(컨퍼런스·교육) 항목 추가 — 저장분에 picksRev 가 없으면(옛 목록) 연구인력 항목이 없을 때만 "기타비용" 항목 앞(없으면 끝)에 끼워 넣고 번호를 적는다.
    //   설정 페이지가 저장할 때 picksRev 를 같이 적으므로 그 뒤 사용자가 지운 항목은 다시 생기지 않는다. claimHelper·quickPicks 는 DEFAULTS 와 같은 객체일 수 있어 새 것으로 바꿔 쓴다
    //   picksRev 2·3 (2026-11-04): attachKinds 가 옛 기본값 그대로면 새 기본값(인보이스·거래명세서·공문·기타)으로, expenseUses 의 기본 줄(지출 내용=청구종류)이 그대로면 서류(셋째 값)가 붙은 새 기본 줄로
    if (s.claimHelper && !(Number(s.claimHelper.picksRev) >= PICKS_REV)) {
      const rev = Number(s.claimHelper.picksRev) || 0;
      const ch = s.claimHelper = Object.assign({}, s.claimHelper);
      if (rev < 3) {
        if (Array.isArray(ch.attachKinds) && OLD_KINDS.includes(ch.attachKinds.join('|'))) ch.attachKinds = DEFAULTS.claimHelper.attachKinds.slice();
        if (Array.isArray(ch.expenseUses)) ch.expenseUses = ch.expenseUses.map((l) => DEFAULTS.claimHelper.expenseUses.find((d) => d !== l && d.split('=').slice(0, 2).join('=') === String(l || '').trim()) || l);
      }
      if (rev < 1 && Array.isArray(ch.quickPicks)) {
        const qp = ch.quickPicks = ch.quickPicks.slice();
        const has = qp.some((l) => /연구인력/.test(String(l || '').replace(/\s+/g, '')));
        if (!has) {
          const at = qp.findIndex((l) => /기타비용/.test(String(l || '')));
          const line = DEFAULTS.claimHelper.quickPicks.find((l) => /^연구인력/.test(l));
          if (at >= 0) qp.splice(at, 0, line); else qp.push(line);
        }
      }
      ch.picksRev = PICKS_REV;
    }
    // MIG-12 (2026-11-26): 사용일자 조회 시작 기본값 6 → 3개월. 설정 페이지가 기본값까지 통째로 저장하므로 monthsRev 가 없는 저장분의 6 은 옛 기본값으로 보고 3 으로 바꾼다.
    //   설정 페이지가 저장할 때 monthsRev 를 같이 적으므로 그 뒤 사용자가 고른 6 은 그대로. 6 이 아닌 값(사용자가 바꾼 것)은 건드리지 않는다
    if (!(Number(s.monthsRev) >= MONTHS_REV)) {
      if (Number(s.monthsBack) === 6) s.monthsBack = 3;
      s.monthsRev = MONTHS_REV;
    }
    return s;
  }
  /* 저장된 설정 → 쓰는 설정: 기본값과 깊이 합친 뒤 migrate. 0.8.6 이하(원노트·MCP)·0.8.7 개발 중(Microsoft 로그인)의 plus 저장분은 migrate 가 옛 칸을 버리고 enabled·동기화 항목 체크만 이어받아
   * 공유 폴더(기본 내 OneDrive 의 문서/업무/shared 아래 과제별 폴더)로 간다. 테스트용으로 노출(KRX_SETTINGS.fromStored) */
  function fromStored(stored) {
    stored = isObj(stored) ? stored : {};
    const plus = isObj(stored.plus) ? stored.plus : {};
    stored = Object.assign({}, stored, { plus: Object.assign({}, plus) });   // plus 는 늘 새 객체로 — merge 가 깊이 합쳐 DEFAULTS.plus 를 그대로 돌려주지 않게 (migrate 가 s.plus 에 쓴다)
    return migrate(merge(DEFAULTS, stored));
  }
  async function load() {
    let stored = {};
    try { stored = (await chrome.storage.sync.get('settings')).settings || {}; }
    catch (e) { stored = (await chrome.storage.local.get('settings')).settings || {}; }
    return fromStored(stored);
  }
  async function save(s) {
    try { await chrome.storage.sync.set({ settings: s }); }
    catch (e) { await chrome.storage.local.set({ settings: s }); }
  }
  /* 공유할 과제 — scope 'pick' 이면 고른 과제번호 배열, 'all'(기본)이면 null(= 참여 과제 모두). background.js shareSync · lib/rnd-api.js(패널 settings.sharePick) · 설정 페이지가 같이 쓴다 */
  function sharePick(plus) { return plus && plus.scope === 'pick' ? (Array.isArray(plus.projects) ? plus.projects : []).map(String) : null; }
  /* 가맹점 파일(common)을 읽기로 공유할 과제 — sitesScope 'pick' 이면 고른 과제번호 배열, 'all'(기본)이면 null(= 참여 과제 모두의 참여인력). background.js shareSitesPeople · shareSitesFolder · 설정 페이지 */
  function sitesPick(plus) { return plus && plus.sitesScope === 'pick' ? (Array.isArray(plus.sitesProjects) ? plus.sitesProjects : []).map(String) : null; }
  /* 이 과제를 공유 (Plus) 로 맞추는가 — 공유 켜짐 · 과제별 공유 켜짐이고 (전체이거나 고른 과제). 사업비 관리 과제 카드의 공유 줄(lib/staff-ui.js) */
  function sharesProject(plus, prjNo) { if (!plus || !plus.enabled || plus.projectSync === false) return false; const pick = sharePick(plus); return !pick || pick.includes(String(prjNo || '')); }
  /* 청구 준비 첨부 파일의 종류 목록 = 늘 보이는 종류(claimHelper.attachKinds) + 고른 지출 내용의 서류(expenseUses 줄 "지출 내용=청구종류=서류, 서류" 의 셋째 값).
   * 지출 내용을 안 골랐으면(use 가 비면) 모든 지출 내용의 서류. 패널(lib/render.js 파일 칩)·Claude 자동 분류(lib/prep-ai.js)가 같이 쓴다 (2026-11-04) */
  function attachKindsFor(kinds, uses, use) {
    const lines = (Array.isArray(uses) ? uses : []).map((l) => String(l || '').trim()).filter((l) => l && !l.startsWith('#'));
    const mine = use ? lines.filter((l) => l.split('=')[0].trim() === use) : lines;
    const docs = mine.flatMap((l) => l.split('=').slice(2).join('=').split(/[,·]/));
    return Array.from(new Set((Array.isArray(kinds) ? kinds : DEFAULTS.claimHelper.attachKinds).concat(docs).map((k) => String(k || '').trim()).filter(Boolean)))
      .sort((a, b) => (a === '기타') - (b === '기타'));   // 기타는 지출 내용의 서류 뒤, 맨 끝
  }
  /* 지출 내용 줄(expenseUses "지출 내용=청구종류=…") → [{ name, item }] — item 은 그 청구종류의 빠른 선택 항목(picks: { label, kw, … }; 표시이름 → 띄어쓰기 무시 → 세목 항목명 순, lib/prep.js pickLabelOf 와 같음).
   * 항목을 못 찾은 줄·이름이 겹친 줄은 뺀다. R&D ERP 청구서 화면의 지출 내용 칸(content/rnd-claim.js)이 쓴다 (2026-11-04) */
  function expenseUseItems(list, picks) {
    const sq = (v) => String(v || '').replace(/\s+/g, ''), ps = picks || [], seen = new Set();
    return (Array.isArray(list) ? list : []).map((line) => {
      const [name, type] = String(line || '').trim().split('=').map((x) => x.trim());
      if (!name || !type || name.startsWith('#') || seen.has(name)) return null;
      seen.add(name);
      const item = ps.find((p) => p.label === type) || ps.find((p) => sq(p.label) === sq(type)) || ps.find((p) => sq(p.kw) === sq(type));
      return item ? { name, item } : null;
    }).filter(Boolean);
  }
  function parseJson(s, fallback) { try { return s ? JSON.parse(s) : (fallback || {}); } catch (e) { return fallback || {}; } }
  g.KRX_SETTINGS = { DEFAULTS, PICKS_REV, MONTHS_REV, merge, migrate, fromStored, load, save, parseJson, isV1Base, sharePick, sitesPick, sharesProject, attachKindsFor, expenseUseItems };
})(typeof self !== 'undefined' ? self : this);
