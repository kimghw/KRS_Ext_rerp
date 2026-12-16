# KR Rules API 클라이언트

Node.js 22 이상에서 한국선급 규정 목록과 KR Rules 본문을 조회해 JSON을 받습니다. 추가 패키지 설치는 없으며 Chrome 확장이나 Help 서버에 의존하지 않습니다. 공개 배포 목록, 회사 로그인 세션, 공식 API 키 모드를 제공합니다.

| 모드 | 인증 | 실행 조건 |
| --- | --- | --- |
| `catalogue` | 없음 | 브라우저 없이 공식 배포 HTML의 규정 목록·문서 링크 조회 |
| `session-list`, `session-read` | eClass SSO → KR Rules 로그인 세션 | 회사 Chrome 실행 중, 로컬 디버그 포트(현재 PC: `9333`) 연결 |
| `read`, `parts`, `search`, `clause`, `citation` | KR Rules API 키 | 브라우저 없이 실행 |

- [API 키 발급·사용 안내](https://rules.krs.co.kr/account/api)
- [공식 OpenAPI 명세](https://rules.krs.co.kr/api/rule/v1/openapi.json)
- API 주소: `https://rules.krs.co.kr/api/rule/v1/`

## 강선규칙 외의 규정 목록도 조회

```powershell
node rules-api/cli.js catalogue --year 2026 --lang ko
```

이 명령은 [2026년 공식 배포 목록](https://www.krs.co.kr/KRRules/KRRules2026/KRRulesK.html)을 한 번 읽어 제목과 문서 URL을 JSON으로 정리합니다. 로그인·Chrome·API 키가 필요하지 않습니다. **한국선급이 제공하는 JSON API가 아니라, 공개 HTML 목록을 클라이언트에서 변환한 결과**이며 `source: "public-catalogue"`와 `sourceUrl`로 구분합니다. PDF 본문은 다운로드하지 않습니다.

`--lang en`은 영문 배포 목록을 조회합니다. `year`는 배포 목록의 연도이며, 각 문서의 개정 연도는 해당 원문을 따릅니다. 결과의 `categories[]`에는 분류 제목과 `items[]`의 문서 제목·PDF URL이 있고, `supplementary[]`에는 통합본 등 보조 문서 링크가 있습니다.

```javascript
const { PublicCatalogueClient } = require('./rules-api/catalogue-client');
const catalogue = new PublicCatalogueClient();
catalogue.list({ year: 2026, lang: 'ko' }).then(console.log).catch(console.error);
```

2026년 국문 목록에는 안내서 2항목, 선급 및 강선규칙 16항목, 해양구조물 규칙·지침 7항목, 기타 기술규칙·지침·기준 48항목이 있습니다. 강선규칙은 **15편**이지만 제7편이 두 링크로 나뉘어 16항목입니다. 따라서 링크 수를 규정집의 종류 수나 PDF 파일 수로 단정하지 않습니다. 통합본·회보·정오표 등 보조 링크도 별도로 구분합니다.

`session-list`의 15편은 **선급 및 강선규칙** 범위입니다. 해양구조물·저인화점연료선박·선박용 배터리시스템·자율운항선박 등의 목록을 찾으려면 `catalogue`를 사용합니다. 공개 목록에 있는 모든 문서가 KR Rules 본문 API로도 제공되는지는 확인되지 않았습니다.

`catalogue`의 범위도 **해당 연도의 선급기술규칙 배포 페이지**까지입니다. 별도의 [지침서 열람 게시판](https://www.krs.co.kr/kor/BBS/BF_Main.aspx?MRID=275&URID=75)에 있는 HAZID/HAZOP, 액화수소 산적운반선, 하이브리드 전력시스템 등의 가이드라인과 회보·기술정보 게시판은 현재 포함하지 않습니다. 지침서 게시판에는 개정 이력·무효 기록도 있으므로 게시글 수를 현행 지침서 종류 수로 보거나 연간 배포 목록 수에 그대로 더하면 안 됩니다.

## 회사 로그인으로 바로 조회

eClass에 로그인해 둔 **회사 Chrome**을 켜 둔 상태에서 실행합니다. 현재 PC에서 확인한 Chrome 연결 주소는 `http://127.0.0.1:9333`입니다.

먼저 목록을 확인합니다.

```powershell
node rules-api/cli.js session-list
node rules-api/cli.js session-list --part 제10편
```

목록 결과는 `parts[]`에 편 이름·제목·진입 URL, `chapters[]`에 장 이름·제목·URL·지침 URL(있을 때), `annexes[]`에 부록 목록을 담습니다. `--part 10`도 사용할 수 있습니다. 목록은 로그인된 **홈 HTML에서 읽은 것**이며 반환값에 `source: "web-home"`, `scope: "steel-ship-parts"`를 명시합니다. 사이트의 공식 JSON 목록 API `/api/rule/v1/parts`는 별도 키가 필요합니다. 한 번의 홈 조회만 하며 각 장의 본문을 차례로 받지 않습니다. 현재 홈에 표시된 강선규칙 범위이며 한국선급의 모든 발행물을 뜻하지 않습니다.

목록에서 고른 규칙 장 URL로 본문을 조회합니다.

```powershell
node rules-api/cli.js session-read 'https://rules.krs.co.kr/part/제10편/chapter/1장'
```

이 모드는 사이트 화면이 사용하는 **`GET /api/fragment`**를 회사 로그인 세션으로 호출합니다. API 키가 필요하지 않습니다. KR Rules 로그인이 풀려 있으면 eClass의 SSO 진입 페이지를 한 번 거쳐 다시 조회합니다. eClass 로그인도 풀렸으면 회사 Chrome에서 다시 로그인한 뒤 실행합니다.

조회할 때만 비활성 임시 탭을 만들고 끝나면 닫습니다. Chrome 연결이 끊기거나 탭 생성 응답을 받지 못한 경우에는 임시 탭이 남을 수 있습니다. 기존 eClass 탭이나 사용자의 다른 탭은 옮기거나 닫지 않습니다. 비밀번호·UID·SID·쿠키 값을 Node로 가져오거나 파일에 저장하지 않고, 인증 요청은 Chrome 안에서 처리합니다.

반환값의 `data`는 웹 API가 반환한 원본 JSON(`html`, `part`, `block`, `chapter`, `exact`, `label`, `wrapper`), `text`는 그 HTML에서 읽은 텍스트입니다. `sourceUrl`, `title`, `uiLang`, `key`, `nextKey`도 함께 제공합니다. `uiLang`은 화면 UI 언어이며 규칙 본문의 언어를 뜻하지 않습니다. 기본은 장의 첫 본문 블록이며, 지정한 키가 있으면 해당 블록을 한 번 조회합니다.

```powershell
# 이전 응답의 nextKey 또는 화면에서 확인한 본문 키를 지정
node rules-api/cli.js session-read 'https://rules.krs.co.kr/part/제10편/chapter/1장' --key 2cuSkW

# 다른 로컬 포트에 연결된 회사 Chrome
node rules-api/cli.js session-read 'https://rules.krs.co.kr/part/제10편/chapter/1장' --cdp-url http://127.0.0.1:9333
```

`nextKey`는 현재 화면에 로드된 다음 블록이 있을 때만 제공하며, 장 전체의 끝을 보장하는 커서가 아닙니다. 자동으로 다음 블록을 수집하지 않습니다. 이 모드는 현재 웹 화면이 반환하는 본문을 그대로 사용합니다. `--lang`, `--edition`, `--from`, `--to`는 지원하지 않으며, URL에 언어·판·블록 쿼리가 있으면 오류로 안내합니다. 따라서 목록에 포함된 **지침·부록 URL은 현재 `session-read`의 본문 조회 범위에 포함되지 않습니다**. 실제 확인에서도 한글 편·장 URL과 한국어 UI 아래에 영문 규칙 본문이 반환되었으므로, URL이나 UI 언어로 본문 언어를 판단하면 안 됩니다.

현재 연결 방식은 로컬 Chrome DevTools Protocol(CDP)입니다. 일반 Chrome에 eClass 로그인이 되어 있는 것만으로는 연결되지 않으며 해당 회사 Chrome의 로컬 디버그 포트가 열려 있어야 합니다. 클라이언트는 Chrome을 새로 띄우거나 디버그 설정을 변경하지 않습니다. 완전히 Chrome 없이 실행하려면 아래 공식 API 키 모드를 사용합니다.

```javascript
const { SessionRulesClient } = require('./rules-api/session-client');
const rules = new SessionRulesClient();
async function main() {
  const catalogue = await rules.list({ part: '제10편' });
  console.log(catalogue);
  const result = await rules.readUrl('https://rules.krs.co.kr/part/제10편/chapter/1장');
  console.log(result);
}
main().catch(error => {
  console.error(error.code, error.message);
  process.exitCode = 1;
});
```

실제 SSO 경로, 웹 API와 공식 API의 구분, 확인 결과는 [회사 인증 검토](AUTH.md)에 정리했습니다.

## 공식 API 키로 사용하기

1. eClass의 **KR Rules** 메뉴로 자동 로그인하고 **API 신청**에서 키를 만듭니다. 신청 화면이 홈으로 되돌아오면 관리자에게 API 사용·발급 권한을 확인합니다. 최초 키 발급은 웹 화면에서 하며, 이후 조회는 이 클라이언트만으로 실행합니다.
2. 계정에 **규칙 조회·검색** 기능이 허용되어 있어야 합니다. `403`이면 관리자에게 해당 기능 권한을 확인합니다.
3. 프로젝트 폴더에서 PowerShell을 열고 다음 명령으로 현재 터미널에 키를 설정합니다. 실제 키는 비밀번호 입력창에 붙여 넣습니다. 키 자체는 명령 기록에 남지 않습니다.

```powershell
$rulesSecret = Read-Host 'KR Rules API 키' -AsSecureString
$env:KR_RULES_API_KEY = [System.Net.NetworkCredential]::new('', $rulesSecret).Password
Remove-Variable rulesSecret
```

키를 채팅·코드·URL에 넣지 않습니다. 클라이언트는 환경 변수에서 읽은 키를 `Authorization: Bearer …` 헤더로만 전송합니다.

서버 연결과 내 키가 읽을 수 있는 편·판·장 목록을 확인합니다.

```powershell
node rules-api/cli.js health
node rules-api/cli.js parts --lang ko
```

`health`는 키 없이 실행할 수 있습니다. 본문 조회를 마친 뒤 현재 터미널의 키를 지우려면 `Remove-Item Env:KR_RULES_API_KEY`를 실행합니다.

## 공식 API로 전달받은 링크 조회

```powershell
node rules-api/cli.js read 'https://rules.krs.co.kr/part/제10편/chapter/1장' --from 1 --to 10
```

퍼센트 인코딩된 원래 링크도 그대로 사용할 수 있습니다. 이 명령은 다음 API를 한 번 호출합니다.

```text
GET /api/rule/v1/paragraphs?part=제10편&chapter=1장&lang=ko&block=rule&from=1&to=10
Authorization: Bearer <환경 변수의 키>
```

실제 요청의 한글은 `URLSearchParams`로 인코딩합니다. `from`·`to`는 장 안의 **문단 번호**이며 조항 번호나 PDF 쪽수가 아닙니다. 응답의 `next`가 숫자이면 그 값을 다음 호출의 `--from`에 넣습니다. `next: null`이면 마지막입니다. 한 번 실행할 때 한 요청만 보내며, 자동으로 전체 장을 모으지 않습니다.

```powershell
# 응답의 next가 11인 경우 다음 10문단
node rules-api/cli.js paragraphs --part 제10편 --chapter 1장 --from 11 --to 20

# 검색, 인쇄된 조항 번호, 특정 문단의 인용 정보
node rules-api/cli.js search '비상소화펌프' --part 제10편 --limit 5
node rules-api/cli.js clause '101' --part 제10편 --chapter 1장
node rules-api/cli.js citation --part 제10편 --chapter 1장 --n 1
```

조항 번호와 읽을 수 있는 편·장은 실제 목록·검색 결과에 맞춰 선택합니다. `--edition 2026`으로 판을 지정할 수 있고, 생략하면 서버가 허용하는 최신 판입니다. 적용된 판은 응답의 `edition`을 확인합니다. 언어는 `--lang ko|en`, 문단·조항·인용의 블록은 `--block rule|guidance|annex`로 지정합니다.

`read`는 `/part/{편}/chapter/{장}` 주소와 `lang`·`edition`·`block` 쿼리를 받습니다. 명령줄 옵션이 URL 쿼리보다 우선합니다. 다른 화면 경로·알 수 없는 쿼리·중복 쿼리·`#`으로 지정한 세부 위치는 잘못된 구간을 조회하지 않도록 오류를 냅니다. 이런 링크는 편·장·문단을 확인한 뒤 `paragraphs` 또는 `clause` 명령으로 조회합니다.

## 다른 Node 프로그램에서 사용

```javascript
const { RulesClient } = require('./rules-api/client');
const rules = new RulesClient(); // process.env.KR_RULES_API_KEY

async function main() {
  const result = await rules.readUrl(
    'https://rules.krs.co.kr/part/제10편/chapter/1장',
    { from: 1, to: 10, lang: 'ko' }
  );
  console.log(result);
}
main().catch(error => {
  console.error(error.code, error.message);
  process.exitCode = 1;
});
```

`parts`, `search`, `clause`, `paragraphs`, `citation`도 객체 인수를 받습니다. 예: `rules.search({ q: '소화펌프', part: '제10편', limit: 5 })`. 본문·표·수식·인용 등 API가 돌려준 JSON은 변형하지 않습니다. 그림 파일 내려받기와 AI 질문(`/ask`)은 이번 클라이언트 범위에 포함하지 않습니다.

## 오류와 이용 범위

성공 결과는 표준 출력에 JSON으로, 오류는 표준 오류에 JSON으로 나오며 종료 코드는 각각 `0`, `1`입니다. 기본 요청 제한 시간은 공식 API 20초, 회사 세션 조회 45초이며 `--timeout-ms` 또는 생성자의 `timeoutMs`로 바꿀 수 있습니다.

| 오류 | 확인할 내용 |
| --- | --- |
| `CHROME_UNAVAILABLE` | 회사 Chrome 실행 여부와 로컬 디버그 포트 |
| `LOGIN_REQUIRED` | 회사 Chrome에서 eClass 로그인 후 재실행 |
| `NOT_FOUND` | 회사 세션 목록의 `--part`가 홈에 표시되는 편인지 확인 |
| `MISSING_API_KEY` | 현재 터미널의 `KR_RULES_API_KEY` 설정 |
| `401` | 키 오타·만료·폐기 여부 |
| `403` | 계정의 API 기능 권한 |
| `404` | 편·판·장·문단이 존재하고 해당 키에 허용되는지 |
| `429` | 오류의 `retryAfter` 초가 지난 뒤 필요할 때 다시 조회 |
| `TIMEOUT` / `NETWORK_ERROR` | 네트워크 연결과 요청 제한 시간 |

공식 API는 리다이렉트와 자동 재시도를 하지 않습니다. 회사 세션 모드는 알려진 SSO 진입 페이지에서만 자동 로그인을 한 번 시도하고, 본문 API의 리다이렉트는 따라가지 않습니다. 서버 오류 본문이나 인증 값을 그대로 출력하지 않습니다.

사이트 안내는 업무 조회를 허용하고 대량 내려받기·자동 수집·다른 서비스 재게재를 금지합니다. 안내 화면의 문단 제한은 10개, 공개 명세의 요약은 100개로 서로 달라 공식 API 모드는 보수적으로 **한 번에 최대 10문단**을 사용합니다. 회사 세션 모드는 선택한 본문 키 하나를 조회하며, 반환 블록의 크기는 웹 API가 정합니다. 실제 권한·한도·지원 판은 서버 응답을 따릅니다.

## 검증 기록

2026-12-16에 회사 eClass SSO로 로그인한 뒤 제10편 1장의 **`/api/fragment` 응답 HTTP `200`과 본문 JSON**을 확인했습니다. 같은 세션에서 공식 `/api/rule/v1/parts`는 키 없이 `401`, `/account/api`는 홈으로 이동했습니다. 공식 API 키로 본문을 읽는 경로는 아직 미검증입니다([회사 인증 검토](AUTH.md)).

`session-list` 실서버 확인에서는 홈에 표시된 **15편·167개 규칙 장**과 지침·부록 링크를 반환했습니다. 이 수는 당시 홈 표시 범위이며 모든 판·발행물을 합한 수가 아닙니다.

```powershell
node --test tests/rules-api.test.js tests/rules-api-cli.test.js tests/rules-session.test.js tests/rules-catalogue.test.js
node rules-api/cli.js catalogue --year 2026
node rules-api/cli.js health
```

자동 테스트는 가짜 HTTP·CDP 응답으로 요청 변환, 인증·권한·요청 한도 오류, 리다이렉트 차단, 시간 초과, 임시 탭 정리, CLI 출력을 확인합니다. 자동 테스트는 실제 규칙 본문을 수집하지 않습니다.
