hosts: mail.google.com
[Gmail — 메일에서 찾기] 출처: 2026-12-02 메일에서 찾기를 붙이며 적은 일반 안내 (실제 찾아오기로 아직 확인 전 — 확인되면 고칠 것)
- 검색: 주소 https://mail.google.com/mail/u/0/#search/<검색어> 로 바로 간다(go). 검색어 문법: {a b} = a 또는 b, after:2026/11/25 before:2026/12/2, from:stripe.com, has:attachment, filename:pdf. 계정이 여럿이면 u/0 · u/1 … 로 바꿔 본다(화면 오른쪽 위 계정).
- 결제 대행사: Anthropic·OpenAI 등은 Stripe 가 보낸 "Your receipt from …" / "… 영수증" 메일에 Receipt-xxxx.pdf · Invoice-xxxx.pdf 가 첨부된다(from:stripe.com 또는 invoice+statements@…). 금액·날짜를 메일 본문에서 맞춘다.
- 목록에서 메일 열기: look 의 목록 줄(role=row · 제목 링크)을 click. 같은 대화에 여러 메일이 묶여 있으면 맨 아래가 최신.
- 첨부 받기: 메일 아래 첨부 카드에 마우스를 올리면 "다운로드"(Download) 단추가 보인다 — look 다운로드 로 그 단추 번호를 찾아 download <번호> <종류>. 안 되면 첨부 카드 링크(주소에 view=att · attid=)를 saveurl.
- 첨부가 없을 때: 메일 오른쪽 위 ⋮(더보기) › 인쇄(Print) 또는 대화의 "모두 인쇄" 가 새 탭에 인쇄용 화면(주소에 view=pt)을 연다 — 그 탭에서 pdf <종류>. Chrome 인쇄 창이 뜨면 key Escape 로 닫고 pdf 를 쓴다.
- 이 결제와 맞지 않는 메일은 열지 않는다.
