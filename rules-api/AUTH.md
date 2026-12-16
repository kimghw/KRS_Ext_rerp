# 회사 계정 SSO와 KR Rules API 인증 검토

2026-12-16 확인. 사용자가 사용하는 경로는 **eClass에서 KR Rules 메뉴를 클릭하는 자동 로그인**이다. 아래는 공개 로그인 코드, 현재 eClass 메뉴, 같은 브라우저의 실제 응답으로 확인한 결과다.

## 확인한 회사 SSO 경로

```text
로그인된 eClass
  → KR Rules 메뉴 (MAP00055)
  → GET https://rules.krs.co.kr/api/auth/intranet-sso
  → eClass loginCheck_json.aspx의 JSONP 응답에서 UID·SID 수신
  → POST https://rules.krs.co.kr/api/auth/intranet-sso
       Content-Type: application/x-www-form-urlencoded
       uid=<eClass 발급 값>&sid=<eClass 발급 값>
  → KR Rules 로그인 세션 → 홈
```

- eClass 메뉴의 `data-link-url`은 `https://rules.krs.co.kr/api/auth/intranet-sso`, `data-sso`는 `N`이다. `N`은 자동 로그인이 없다는 뜻이 아니다. 연결된 KR Rules 페이지 자체가 SSO 중계를 수행한다.
- [SSO 진입 페이지](https://rules.krs.co.kr/api/auth/intranet-sso)의 공개 스크립트는 `https://eclass.krs.co.kr/intra/intranet/Main_N/json/loginCheck_json.aspx?callback=krSsoCb&_=…`를 로드한다. JSONP 응답에서 대소문자 구분 없이 UID·SID를 찾아 같은 SSO 경로에 폼 POST한다.
- eClass에서 UID·SID를 발급받은 뒤 KR Rules 전용 주소와 방식으로 제출한다. 다른 사내 서비스의 로그인 함수를 그대로 호출해서 KR Rules에 로그인되는 구조는 아니다.
- 로그인된 eClass가 있는 브라우저에서 이 진입 경로를 실제로 열어 KR Rules 홈으로 연결되는 것을 확인했다. 조사용 탭은 확인 후 닫았다. UID·SID·쿠키 값을 출력하거나 파일에 저장하지 않았고, API 키 생성도 하지 않았다.

## 로그인과 API 권한은 별도

[공개 OpenAPI 명세](https://rules.krs.co.kr/api/rule/v1/openapi.json)는 조회 API의 인증을 HTTP Bearer로 정의한다. `/health`만 인증이 없다. SSO 로그인 세션이 API 키를 대신하는지도 직접 확인했다.

| 확인 항목 | 관찰 결과 |
| --- | --- |
| eClass → KR Rules SSO | KR Rules 홈으로 정상 연결 |
| 같은 회사 로그인 세션으로 원래 링크 `/part/제10편/chapter/1장` 열기 | HTTP `200`, 장 제목과 `main > article` 규칙 본문 표시 |
| 같은 세션으로 웹 화면의 `GET /api/fragment?part=제10편&block=규칙&chapter=1장&key=2cuSkW` 호출 | HTTP `200`, `application/json`, `html`·`part`·`block`·`chapter`·`exact`·`label`·`wrapper` 반환 |
| 로그인된 KR Rules 홈의 편·장 목록 | HTML에 편 카드와 장·지침·부록 링크 포함. 별도 세션용 JSON 목록 요청은 확인하지 못함 |
| 로그인된 KR Rules에서 `GET /api/rule/v1/parts`, Bearer 헤더 없음 | `401`, 오류 코드 `unauthorized` |
| 같은 로그인 상태에서 `GET /account/api` | 리다이렉트 후 `/` 홈으로 이동, 최종 HTTP `200` |

따라서 **회사 포털 로그인이 성공해도 공식 조회 API에는 별도 API 키가 필요하다.** 현재 확인한 계정에서 API 신청 화면이 열리지 않는 이유는 응답에 표시되지 않았다. 계정 권한이나 서비스 정책을 관리자에게 확인해야 하며, 위 리다이렉트만으로 특정 권한이 꺼졌다고 단정하지 않는다.

공개 화면의 안내에는 API 사용 허용과 별도로 **규칙 조회·검색**, **AI 질문** 기능 권한이 구분되어 있다. 본 클라이언트에는 규칙 조회·검색 권한이 필요하다. API 신청 화면 접근과 키 발급이 가능해도 기능 권한이 없으면 조회가 `403`으로 실패할 수 있다.

## 브라우저 없는 클라이언트에 적용

Chrome 없이 실행하는 공식 API 모드의 연결 순서는 다음과 같다.

1. eClass 메뉴로 KR Rules에 자동 로그인한다.
2. 같은 계정의 `/account/api` 접근·키 발급과 **규칙 조회·검색** 권한을 확인한다. 홈으로 되돌아오면 관리자에게 현재 현상을 전달한다.
3. 키가 발급되면 `KR_RULES_API_KEY` 환경 변수에 설정한다.
4. 이후 Node 클라이언트는 회사 비밀번호나 브라우저 세션 없이 공식 API를 호출한다. API 키의 만료·폐기·권한 변경은 계속 적용된다.

Node 프로세스는 eClass 브라우저의 로그인 쿠키를 자동으로 공유하지 않는다. SSO의 HTTP 요청을 그대로 재현해도 최초 eClass 인증 세션을 별도로 확보해야 하고, 그렇게 얻은 KR Rules 세션도 위 실측처럼 Bearer API 인증을 대신하지 못한다. 회사 비밀번호 저장이나 브라우저 쿠키 추출은 클라이언트에 추가하지 않았다.

API 키 없이 **로그인된 웹 화면의 기능을 중계**하는 경로도 가능하다. 실제로 회사 SSO 세션을 사용해 사용자가 전달한 제10편 1장 화면의 HTTP `200`과 본문 표시를 확인했다. 이 화면은 관찰한 초기 로드에서 장 HTML에 본문을 포함해 전달했고, 공식 Bearer API를 호출하지 않았다. 즉 앞서 확인한 API의 `401`은 회사 로그인으로 웹 본문을 읽을 수 없다는 의미가 아니다.

추가 검증에서는 장 화면의 본문 키를 `/api/fragment`에 보내 JSON을 받는 것까지 성공했다. 이 웹 API는 회사 로그인 세션을 받으며 공식 `/api/rule/v1`과 인증 경로가 다르다. 호출 모양은 다음과 같다.

```javascript
// KR Rules 출처에서 실행: 인증 쿠키는 Chrome이 전송한다.
const params = new URLSearchParams({
  part: '제10편', block: '규칙', chapter: '1장', key: '2cuSkW'
});
const response = await fetch(`/api/fragment?${params}`, {
  credentials: 'same-origin'
});
```

이 경로를 `rules-api/session-client.js`의 `SessionRulesClient`와 CLI의 `session-read` 모드로 구현했다. 호출 구조는 `Node 클라이언트 → Chrome 로컬 CDP(현재 9333) → 로그인된 KR Rules /api/fragment`다. 비활성 임시 탭에서만 작업하고, KR Rules 로그인이 없으면 알려진 eClass SSO 경로를 한 번 거친다. 기존 사용자 탭과 비밀번호·쿠키를 가져오지 않으며, 작업 후 임시 탭을 닫는다.

외부 프로그램은 Node 메서드 호출 또는 CLI의 JSON 출력을 사용할 수 있다. Chrome은 실행 중이고 로컬 디버그 포트에 연결할 수 있어야 한다. 일반 Chrome의 로그인만으로 포트가 자동으로 생기지는 않는다. 별도 로컬 HTTP 서버나 Chrome 확장 중계는 이번 구현에 추가하지 않았다. 원격 사이트의 웹 API는 직접 확인한 요청만 사용하며, 문서화된 공식 API와 달리 사이트 변경에 맞춰 수정이 필요할 수 있다.

목록은 별도 `session-list` / `SessionRulesClient.list()`로 제공한다. 이는 로그인된 홈의 `.portal-card-wrap--chapter-preview` 카드에서 편 제목, 장 링크, 지침 링크, 부록을 읽어 JSON으로 정리하며 **반환 출처는 `web-home`**이다. 공식 목록 API `/api/rule/v1/parts`를 호출한 결과로 표시하지 않는다. 홈 표시용 JavaScript에서도 목록을 다시 가져오는 JSON API 호출은 확인하지 못했다. 목록을 얻기 위해 개별 장 본문을 요청하지 않는다.

## 15편의 범위와 더 넓은 공개 목록

인증된 홈의 모든 `.portal-card`와 편 이외 링크를 추가 확인했다. 카드 15개와 `HOME` 링크가 있으며, 제목은 `Rules and Guidance for the Classification of Steel Ships`였다. 따라서 이 15편은 선급 및 강선규칙의 편 목록이며 한국선급의 모든 규정집 수가 아니다. `session-list`는 `scope: "steel-ship-parts"`로 범위를 표시한다.

별도의 [2026년 공식 배포 페이지](https://www.krs.co.kr/KRRules/KRRules2026/KRRulesK.html)에는 안내서, 선급 및 강선규칙, 해양구조물 규칙·지침, 기타 기술규칙·지침·기준이 실려 있다. 국문 페이지의 주요 링크 수는 각각 2·16·7·48개이며, 강선규칙 16개 링크에는 두 묶음으로 나뉜 제7편이 포함된다. `catalogue` 명령은 이 공개 HTML의 목록 메타데이터를 로그인 없이 한 번 읽어 JSON으로 정리한다. 출처는 `public-catalogue`이며 공식 JSON API 호출 결과로 표시하지 않는다. PDF 본문을 받거나 모든 항목의 Rules API 지원을 검증한 것은 아니다.

## 직접 로그인 폼과의 구분

[일반 로그인 화면](https://rules.krs.co.kr/login)의 공개 JavaScript에는 다음 요청도 있다.

```text
POST /api/auth/login
Content-Type: application/json

{"account":"<회사 아이디>","password":"<비밀번호>","provider":"intranet"}
```

이것은 사용자가 실제로 이용하는 eClass 자동 로그인 경로와 별개다. 회사 이메일의 `@krs.co.kr`를 제거해 아이디로 정규화하는 코드도 확인했지만, 해당 로그인 요청을 실행하거나 비밀번호를 읽지는 않았다. 서버 내부의 회사 계정 검증 방식, 추가 인증 조건, 로그인 세션 만료·재발급 규칙은 이번 조사로 확정하지 않았다.

API 키가 없는 상태이므로 **인증된 공식 API의 실제 본문 조회는 여전히 미검증**이다. 회사 SSO 연결, 해당 세션으로 원래 장 화면의 본문 표시와 웹 API `/api/fragment`의 JSON 조회, 로그인 세션만으로 공식 API를 사용할 수 있는지 여부를 확인했다.
