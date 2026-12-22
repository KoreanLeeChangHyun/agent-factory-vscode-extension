/* Shared UI messages. Keys are stable; arguments are opaque source data. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AgentFactoryI18n = api;
})(globalThis, function () {
  "use strict";
  const messages = {
  "serviceAuth.choose": {"en":"Sign in to Agent Factory","ko":"Agent Factory 로그인"},
  "serviceAuth.waiting": {"en":"Signing in to Agent Factory…","ko":"Agent Factory 로그인 중…"},
  "serviceAuth.signOutIncomplete": {"en":"Local sign-out completed, but server session revocation could not be confirmed.","ko":"기기 내 로그인 정보는 삭제했으나 서버 세션 폐기는 확인하지 못했습니다."},
  "serviceAuth.notConfigured": {"en":"Social sign-in has not been configured yet.","ko":"SNS 로그인 운영 설정이 아직 완료되지 않았습니다."},
  "serviceAuth.failed": {"en":"Social sign-in failed or was cancelled. Please try again.","ko":"SNS 로그인이 실패했거나 취소되었습니다. 다시 시도해 주세요."},
  "serviceAuth.unsupportedScope": {"en":"The requested sign-in permissions are not supported.","ko":"지원하지 않는 로그인 권한입니다."},
  "secureInput.masked": {"en":"[Hidden message]","ko":"[가려진 메시지]"},
  "secureInput.key": {"en":"Secure key","ko":"보안 키"},
  "secureInput.value": {"en":"Secure value","ko":"보안 값"},
  "secureInput.keys": {"en":"Secure keys","ko":"보안 키"},
  "secureInput.keyChip": {"en":"Secure key: agents can use it but cannot read its value","ko":"보안 키: 에이전트는 키만 사용하고 값은 읽을 수 없습니다"},
  "secureInput.reference": {"en":"[Secure value key: {0}]","ko":"[보안 값 키: {0}]"},
  "secureInput.unavailable": {"en":"Secure values are unavailable: {0}","ko":"보안 값을 사용할 수 없습니다: {0}"},
  "helpTip.label": {"en":"Help","ko":"도움말"},
  "secureKeys.manage": {"en":"Manage","ko":"관리"},
  "secureKeys.loading": {"en":"Loading secure keys…","ko":"보안 키를 불러오는 중…"},
  "secureKeys.empty": {"en":"No secure keys are registered.","ko":"등록된 보안 키가 없습니다."},
  "secureKeys.allAttached": {"en":"Every registered key is attached.","ko":"등록된 키가 모두 첨부되었습니다."},
  "secretManager.title": {"en":"Variables","ko":"변수 관리"},
  "secretManager.add": {"en":"Add","ko":"추가"},
  "secretManager.name": {"en":"Key","ko":"키"},
  "secretManager.storedAt": {"en":"Registered","ko":"등록"},
  "secretManager.usedAt": {"en":"Last used","ko":"마지막 사용"},
  "secretManager.actions": {"en":"Actions","ko":"작업"},
  "secretManager.never": {"en":"Not used","ko":"사용 안 함"},
  "secretManager.replace": {"en":"Replace value","ko":"값 교체"},
  "secretManager.newValue": {"en":"New value","ko":"새 값"},
  "secretManager.save": {"en":"Save","ko":"저장"},
  "secretManager.cancel": {"en":"Cancel","ko":"취소"},
  "secretManager.delete": {"en":"Delete","ko":"삭제"},
  "secretManager.confirmDelete": {"en":"Confirm delete","ko":"삭제 확인"},
  "secretManager.empty": {"en":"No secure keys are registered.","ko":"등록된 보안 키가 없습니다."},
  "secretManager.storeFailed": {"en":"Could not save the value. Please try again.","ko":"값을 저장하지 못했습니다. 다시 시도해 주세요."},
  "secretManager.deleteFailed": {"en":"Could not delete {0}.","ko":"{0}을(를) 삭제하지 못했습니다."},
  "variables.shortcuts.hint": {"en":"Type / in the chat input to insert one.","ko":"채팅 입력창에서 /로 넣습니다."},
  "variables.secrets.hint": {"en":"Type $ in the chat input to attach one.","ko":"채팅 입력창에서 $로 첨부합니다."},
  "variables.shortcuts.description": {"en":"Description","ko":"설명"},
  "variables.shortcuts.updatedAt": {"en":"Modified","ko":"수정일"},
  "variables.shortcuts.empty": {"en":"No prompt shortcuts yet.","ko":"등록된 프롬프트 단축어가 없습니다."},
  "work.controls": {"en":"Controls","ko":"제어"},
  "work.queryCount": {"en":"Queries {0} / {1}","ko":"질의 {0} / 전체 {1}"},
  "work.round": {"en":"Run {0}","ko":"{0}회차"},
  "work.requestCount": {"en":"Requests {0}","ko":"요청 {0}"},
  "work.reportCount": {"en":"Reports {0}","ko":"보고 {0}"},
  "work.similarCount": {"en":"Similar queries {0}","ko":"유사 질의 {0}"},
  "work.noPerformer": {"en": "No helper assigned", "ko": "배정된 보조자 없음"},
  "work.performers": {"en": "Helpers {0}", "ko": "보조자 {0}"},
  "work.noneRecorded": {"en":"No record","ko":"기록 없음"},
  "work.query": {"en":"Query","ko":"질의"},
  "work.interviewAnswer": {"en":"Interview answer · Option {0} — {1}","ko":"인터뷰 답변 · {0}번 선택 — {1}"},
  "work.interviewQuestion": {"en":" · Question {0}/{1}","ko":" · 질문 {0}/{1}"},
  "work.queries": {"en":"Queries {0}","ko":"질의 {0}"},
  "work.context.details": {"en":"Ctx left {0}% · {1} / {2} used","ko":"컨텍스트 잔여 {0}% · {1} / {2} 사용"},
  "work.queryAssignments": {"en":"Queries assigned to {0}","ko":"{0}에 배정된 질의"},
  "work.rowActions": {"en":"Actions for {0}","ko":"{0} 작업 메뉴"},
  "work.unassigned": {"en":"Awaiting assignment","ko":"배정 대기"},
  "work.userQuery": {"en":"Your query","ko":"사용자님 질의"},
  "work.finalResult": {"en":"Final result","ko":"최종 결과"},
  "work.assigned": {"en":"Assigned","ko":"배정 완료"},
  "work.routing.waiting": {"en":"Awaiting assignment","ko":"분배 대기"},
  "work.routing.running": {"en":"Assigning","ko":"분배 중"},
  "work.routing.failed": {"en":"Assignment failed","ko":"분배 실패"},
  "work.routing.cancelled": {"en":"Assignment cancelled","ko":"분배 취소"},
  "work.routing.unknown": {"en":"Assignment record unavailable","ko":"분배 기록 미확인"},
  "work.pending.unavailable": {"en":"This query is no longer an unsent failed message. Refresh its status before trying again.","ko":"현재 다시 보내거나 삭제할 수 있는 미전송 항목이 아닙니다. 상태를 새로고침해 주세요."},
  "work.pending.missing": {"en":"The original send data is unavailable. Check this message in its original conversation.","ko":"원래 전송 정보를 찾을 수 없습니다. 원본 대화에서 메시지 상태를 확인해 주세요."},
  "work.pending.retryFailed": {"en":"The message could not be resent. Check the conversation error and try again.","ko":"다시 보내지 못했습니다. 대화의 오류를 확인한 후 다시 시도해 주세요."},
  "work.directProcessing": {"en":"Processing directly","ko":"직접 처리"},
  "work.reportReturned": {"en":"Result recorded","ko":"결과 기록됨"},
  "work.sessionTree": {"en":"Query distribution, execution and results","ko":"질의 분배·수행·결과"},
  "work.noAttention": {"en":"No sessions need attention.","ko":"현재 확인할 세션이 없습니다."},
  "work.noQueries": {"en":"No queries.","ko":"질의가 없습니다."},
  "interview.toggle": {"en":"Interview window", "ko":"인터뷰 창"},
  "interview.none": {"en":"No interview in progress.", "ko":"진행 중인 인터뷰가 없습니다."},
  "work.owner.state.working": {"en":"Working", "ko":"작업 중"},
  "work.owner.state.helpers": {"en":"Helpers working", "ko":"보조자 작업 중"},
  "work.owner.state.input": {"en":"Needs input", "ko":"입력 필요"},
  "work.owner.state.failed": {"en":"Failed", "ko":"실패"},
  "work.owner.state.queued": {"en":"Queued", "ko":"순서 대기"},
  "work.owner.state.idle": {"en":"Idle", "ko":"쉬는 중"},
  "work.activity.queued": {"en":"{0} queued", "ko":"대기 {0}"},
  "work.activity.helpers": {"en":"{0} helpers", "ko":"보조자 {0}"},
  "work.activity.attention": {"en":"Needs your check", "ko":"확인 필요"},
  "work.activity.label": {"en":"{0} current activity: {1}", "ko":"{0} 현재 활동: {1}"},
  "work.helpers.more": {"en":"+{0} more", "ko":"+{0}명"},
  "work.outcome.answered": {"en":"Answered","ko":"답변함"},
  "work.outcome.changed": {"en":"Changed","ko":"수정함"},
  "work.outcome.checked": {"en":"Changed · checks passed","ko":"수정함 · 검사 통과"},
  "work.outcome.checksFailed": {"en":"Changed · checks failed","ko":"수정함 · 검사 실패"},
  "work.outcome.verified": {"en":"Verified","ko":"검증함"},
  "work.outcome.written": {"en":"Written","ko":"작성함"},
  "work.outcome.documents": {"en":"{0} documents","ko":"문서 {0}개"},
  "work.outcome.made": {"en":"Made","ko":"만듦"},
  "work.outcome.artifacts": {"en":"{0} artifacts","ko":"산출물 {0}개"},
  "work.outcome.files": {"en":"{0} files","ko":"파일 {0}개"},
  "work.outcome.file": {"en":"{0} file","ko":"파일 {0}개"},
  "work.attachment.images": {"en":"[Image {0}]", "ko":"[이미지 {0}]"},
  "work.attachment.files": {"en":"[File {0}]", "ko":"[파일 {0}]"},
  "work.attachment.unknown": {"en":"[Attachment]", "ko":"[첨부]"},
  "work.owner.running": {"en":"Owner working", "ko":"담당자 진행 중"},
  "work.helper.running": {"en":"Helper working", "ko":"보조자 진행 중"},
  "work.helper.report": {"en":"{0} request and result", "ko":"{0} 요청·결과"},
  "work.helper.report.request": {"en":"Request", "ko":"요청"},
  "work.helper.report.result": {"en":"Result", "ko":"결과"},
  "work.helper.reportPending": {"en":"The result appears once the work ends", "ko":"작업이 끝나면 결과가 표시됩니다"},
  "work.helper.report.noResult": {"en":"No result was recorded for this run", "ko":"이 실행에 기록된 결과가 없습니다"},
  "work.helper.report.error": {"en":"The request and result could not be read", "ko":"요청과 결과를 읽지 못했습니다"},
  "work.helper.dismiss": {"en":"Close {0}", "ko":"{0} 닫기"},
  "work.helperDocument.missing": {"en":"{0} has no recorded {1} for run {2}", "ko":"{0}의 실행 {2}에 기록된 {1} 파일이 없습니다"},
  "work.showReviewed": {"en":"Show reviewed records","ko":"확인한 기록 표시"},
  "work.unreadResults": {"en":"Unreviewed {0}","ko":"미확인 결과 {0}"},
  "work.reviewPending": {"en":"Awaiting review","ko":"확인 대기"},
  "work.actions": {"en":"Work actions","ko":"작업 메뉴"},
  "work.moveUp": {"en":"Move up","ko":"위로 이동"},
  "work.moveDown": {"en":"Move down","ko":"아래로 이동"},
  "ownerFlow.kind.domain": {"en":"Domain","ko":"도메인"},
  "work.readError": {"en":"Unable to refresh execution records.","ko":"실행 기록을 새로 불러오지 못했습니다."},
  "work.overviewShort": {"en":"List","ko":"목록"},
  "work.unlinked": {"en":"Request link unconfirmed","ko":"요청 연결 미확인"},
  "work.sessionRole.add": {"en": "+ Role", "ko": "+ 역할"},
  "work.sessionRole.edit": {"en": "Change the role of {0}", "ko": "{0} 역할 변경"},
  "work.sessionRole.input": {"en": "Role of {0}", "ko": "{0} 역할"},
  "work.teamRoom.count": {"en": "Team chat {0}", "ko": "팀 채팅 {0}"},
  "helper.numbered": {"en": "Helper {0}", "ko": "보조자 {0}"},
  "helper.unnumbered": {"en": "Helper", "ko": "보조자"},
  "helper.report": {"en": "Full report", "ko": "보고서 원문"},
  "helper.kind.explore": {"en": "Explore", "ko": "탐색"},
  "helper.kind.workLight": {"en": "Fix", "ko": "수정"},
  "helper.kind.work": {"en": "Build", "ko": "개발"},
  "helper.kind.scribe": {"en": "Docs", "ko": "문서"},
  "helper.kind.designer": {"en": "Image", "ko": "이미지"},
  "helper.kind.verification": {"en": "Verify", "ko": "검증"},
  "helper.working": {"en": "The helper is working.", "ko": "보조자가 작업 중입니다."},
  "helper.request": {"en": "Request", "ko": "요청서"},
  "helper.starting": {"en": "Starting", "ko": "시작 중"},
  "helper.starting.detail": {"en": "The helper is starting.", "ko": "보조자를 시작하는 중입니다."},
  "helper.open.chat": {"en": "Open chat", "ko": "대화 열기"},
  "helper.column.title": {"en": "Helpers", "ko": "보조자"},
  "helper.column.detail": {"en": "Selected helper", "ko": "고른 보조자"},
  "helper.column.show": {"en": "Show helper", "ko": "보조자 보기"},
  "helper.column.unread": {"en": "Unread result", "ko": "읽지 않은 완료"},
  "helper.column.ended": {"en": "Ended {0}", "ko": "끝난 시각 {0}"},
  "helper.column.retried": {"en": "Retried → {0}", "ko": "다시 시도 → {0}"},
  "helper.column.retried.tip": {"en": "This task was handed to {0}, so it is not counted as failed", "ko": "이 일을 {0}에게 다시 맡겨서 실패 수에 넣지 않습니다"},
  "helper.dock.back": {"en": "Back to helpers", "ko": "보조자 목록으로"},
  "helper.dock.toggle": {"en": "Show or hide helpers", "ko": "보조자 열기·닫기"},
  "helper.column.count.question": {"en": "Question {0}", "ko": "질문 {0}"},
  "helper.column.count.failed": {"en": "Failed {0}", "ko": "실패 {0}"},
  "helper.column.count.unread": {"en": "Unread {0}", "ko": "읽지 않음 {0}"},
  "helper.column.count.working": {"en": "Working {0}", "ko": "진행 중 {0}"},
  "helper.column.count.done": {"en": "Done {0}", "ko": "완료 {0}"},
  "helper.column.loading": {"en": "Loading helpers", "ko": "보조자를 불러오는 중"},
  "helper.answer.label": {"en": "Answer to {0}", "ko": "{0}에 대한 답"},
  "helper.answer.send": {"en": "Send answer", "ko": "답 보내기"},
  "helper.requests": {"en": "Waiting for your answer", "ko": "응답을 기다리는 요청"},
  "helper.request.answer": {"en": "Answer", "ko": "답하기"},
  "helper.receipt.files": {"en": "{0} files changed", "ko": "바뀐 파일 {0}개"},
  "helper.receipt.nofiles": {"en": "No files changed", "ko": "바뀐 파일 없음"},
  "helper.restart": {"en": "Restart", "ko": "다시 시작"},
  "helper.steps": {"en": "Recent steps", "ko": "최근 단계"},
  "helper.changes": {"en": "Changed files", "ko": "바뀐 파일"},
  "helper.change.open": {"en": "Show the changes of {0}", "ko": "{0} 변경 보기"},
  "helper.change.lines": {"en": "{0} lines added, {1} removed", "ko": "{0}줄 추가, {1}줄 삭제"},
  "helper.change.missing": {"en": "{0} is not in the project", "ko": "{0} 파일이 프로젝트에 없습니다"},
  "helper.change.workingTree": {"en": "Working tree", "ko": "작업 트리"},
  "helper.checks.run": {"en": "Checks: run", "ko": "검사: 실행함"},
  "helper.checks.notRun": {"en": "Checks: not run", "ko": "검사: 실행 안 함"},
  "helper.quick.stop": {"en": "Stop {0}", "ko": "{0} 중지"},
  "helper.quick.answer": {"en": "Answer {0}", "ko": "{0}에 답하기"},
  "helper.quick.restart": {"en": "Restart {0}", "ko": "{0} 다시 시작"},
  "helper.quick.result": {"en": "Show the result of {0}", "ko": "{0} 결과 보기"},
  "helper.quick.changes": {"en": "Review the changes of {0}", "ko": "{0} 변경 검토"},
  "helper.row.files": {"en": "{0} files", "ko": "파일 {0}"},
  "helper.row.changes.open": {"en": "Press to review the changed files", "ko": "누르면 바뀐 파일 검토로 이동"},
  "helper.row.took": {"en": "Took {0}", "ko": "걸린 시간 {0}"},
  "helper.detail.tools": {"en": "Helper actions", "ko": "보조자 동작"},
  "helper.notice.question": {"en": "{0} asks a question — {1}", "ko": "{0} 질문 — {1}"},
  "helper.notice.failed": {"en": "{0} failed — {1}", "ko": "{0} 실패 — {1}"},
  "helper.notice.done": {"en": "{0} finished — {1}", "ko": "{0} 완료 — {1}"},
  "work.teamRoom.title": {"en": "Team chat: this owner's helpers talking to each other", "ko": "팀 채팅: 이 담당자의 보조자들이 주고받은 대화"},
  "work.teamRoom.everyone": {"en": "→ whole team", "ko": "→ 팀 전체"},
  "work.teamRoom.user": {"en": "You", "ko": "사용자님"},
  "work.teamRoom.runtime": {"en": "Runtime", "ko": "런타임"},
  "work.teamRoom.empty": {"en": "No messages yet", "ko": "아직 대화가 없습니다"},
  "work.sessionLabel.unavailable": {"en": "This session's role cannot be saved.", "ko": "이 세션의 역할을 저장할 수 없습니다."},
  "work.perDomain": {"en": "Requests per domain", "ko": "도메인당 요청 수"},
  "work.domainCount": {"en": "{0} work items", "ko": "작업 {0}"},
  "work.noDomain": {"en": "No domain", "ko": "도메인 없음"},
  "work.requestedBy": {"en": "Requested by: {0}", "ko": "요청 담당자: {0}"},
  "work.missingResult": {"en": "The original execution record is unavailable.", "ko": "원본 실행 기록을 찾을 수 없습니다."},
  "work.resultError": {"en": "Unable to load this execution result.", "ko": "이 실행의 결과를 불러오지 못했습니다."},
  "work.cachedResult": {"en": "Previously saved answer · the original result could not be checked", "ko": "이전에 저장된 답변 · 원본 결과는 확인할 수 없습니다"},
  "work.missingLogs": {"en": "The selected execution’s log files are unavailable.", "ko": "선택한 실행의 기록 파일을 찾을 수 없습니다."},
  "work.retry": {"en": "Retry", "ko": "다시 조회"},
  "work.errorDetails": {"en": "Error details", "ko": "오류 상세"},
  "work.noControls": {"en": "No helper controls are linked to this item.", "ko": "선택한 항목에 연결된 보조자 제어 대상이 없습니다."},
  "work.relatedControls": {"en": "Select a linked task or helper to manage it.", "ko": "연결된 작업이나 보조자를 선택하면 제어할 수 있습니다."},
  "work.taskColumn": {"en": "Request / task", "ko": "요청 / 작업"},
  "work.activityColumn": {"en": "Recent activity", "ko": "최근 활동"},
  "work.attempts": {"en": "History {0}", "ko": "이력 {0}"},
  "work.previousAttempt": {"en": "Earlier run", "ko": "이전 실행"},
  "work.moreRequests": {"en": "Show {0} more requests", "ko": "이전 요청 {0}개 더 보기"},
  "work.collapse": {"en": "Collapse", "ko": "접기"},
  "work.recordInfo": {"en": "Record IDs", "ko": "기록 정보"},
  "work.title": {"en": "Owners", "ko": "담당자"},
  // The screen was called "작업" until 2026-11-09 (message fdc2b3d7); restored tabs saved with that title still match.
  "work.title.legacy": {"en": "Work", "ko": "작업"},
  "work.detail": {"en": "Work details", "ko": "작업 상세"},
  "work.back": {"en": "Back to list", "ko": "목록으로"},
  "work.write": {"en": "Talk to this session", "ko": "대화하기"},
  "work.conversation": {"en": "Conversation", "ko": "대화"},
  "work.execution": {"en": "Execution", "ko": "실행"},
  "work.result": {"en": "Result", "ko": "결과"},
  "work.loading": {"en": "Loading…", "ko": "불러오는 중…"},
  "page.loading": {"en": "Loading…", "ko": "불러오는 중…"},
  "page.loadingSlow": {"en": "Loading is taking longer than usual…", "ko": "불러오기가 늦어지고 있습니다…"},
  "work.noRun": {"en": "No recorded execution is selected.", "ko": "선택한 항목에 연결된 실행 기록이 없습니다."},
  "work.model.unknown": {"en": "Unknown", "ko": "미확인"},
  "work.model.details": {"en": "Model: {0}\nReasoning effort: {1}", "ko": "모델: {0}\n추론 수준: {1}"},
  "work.noChat": {"en": "No conversation identity is recorded.", "ko": "대화 세션 식별자가 기록되어 있지 않습니다."},
  "work.readonly": {"en": "Viewing · select “Talk to this session” to compose", "ko": "열람 중 · 작성하려면 대화하기를 선택하세요"},
  "work.viewOnly": {"en": "This helper conversation is view-only.", "ko": "보조자 대화는 읽기 전용입니다."},
  "work.recipient": {"en": "Recipient: {0}", "ko": "전송 대상: {0}"},
  "work.emptyResult": {"en": "No result has been recorded.", "ko": "아직 기록된 결과가 없습니다."},
  "work.overview": {"en": "Work overview", "ko": "작업 목록"},
  "work.description": {"en": "Requests, helpers and results in one place", "ko": "요청·보조자·결과를 한 화면에서 확인합니다."},

  "ui.testing.tab": {"en": "Testing", "ko": "테스트"},
  "ui.testing.empty": {"en": "No saved environments", "ko": "등록된 환경 없음"},
  "ui.testing.loading": {"en": "Loading environments…", "ko": "환경 불러오는 중…"},
  "ui.testing.environments": {"en": "Environments", "ko": "환경"},
  "ui.testing.sessions": {"en": "Test runs", "ko": "테스트 기록"},
  "ui.testing.noSessions": {"en": "No test runs", "ko": "테스트 기록 없음"},
  "ui.testing.scenarioCount": {"en": "{0} scenarios", "ko": "시나리오 {0}개"},
  "ui.testing.state.starting": {"en":"Starting","ko":"준비 중"},
  "ui.testing.state.ready": {"en":"Ready","ko":"준비됨"},
  "ui.testing.state.reviewing": {"en":"In review","ko":"검토 중"},
  "ui.testing.state.finished": {"en":"Finished","ko":"종료됨"},
  "ui.testing.state.failed": {"en":"Failed","ko":"실패"},
  "ui.testing.state.interrupted": {"en":"Interrupted","ko":"중단됨"},
  "ui.testing.state.stale": {"en":"Needs rechecking","ko":"재확인 필요"},
  "ui.testing.state.passed": {"en":"Passed","ko":"통과"},
  "ui.testing.state.unverified": {"en":"Unverified","ko":"미확인"},
  "ui.testing.state.pending": {"en":"Pending","ko":"대기"},
  "ui.testing.browser": {"en": "Browser", "ko": "브라우저"},
  "ui.testing.command": {"en": "Command", "ko": "명령"},
  "ui.testing.execution": {"en": "Execution", "ko": "실행"},
  "ui.testing.automation": {"en": "Automated checks", "ko": "자동 검사"},
  "ui.testing.human": {"en": "Human review", "ko": "사용자 검토"},
  "dashboard.filter.period": {"en": "Period", "ko": "기간"},
  "dashboard.page.overview": {"en":"Overview","ko":"현황"},
  "dashboard.page.tokens": {"en":"Tokens","ko":"토큰 분석"},
  "dashboard.page.resources": {"en":"Skills & documents","ko":"스킬·문서"},
  "dashboard.page.questions": {"en":"Questions","ko":"질문 분석"},
  "dashboard.page.logs": {"en":"Logs","ko":"로그"},
  "dashboard.tokenScope": {"en":"Token scope","ko":"토큰 집계 범위"},
  "dashboard.scope.project": {"en":"This project","ko":"이 프로젝트"},
  "dashboard.scope.providers": {"en":"Provider history","ko":"공급자 기록"},
  "dashboard.todayProject": {"en":"Today in this project · UTC","ko":"오늘 · 이 프로젝트 · UTC"},
  "dashboard.emptyToday": {"en":"No runs recorded today.","ko":"오늘 기록된 실행이 없습니다."},
  "dashboard.loading": {"en":"Loading…","ko":"조회 중입니다…"},
  "dashboard.account.snapshotRefreshing": {"en":"Previous values · refreshing…","ko":"이전 조회 값 · 갱신 중"},
  "dashboard.account.snapshotDelayed": {"en":"Previous values · refresh delayed","ko":"이전 조회 값 · 갱신 지연"},
  "dashboard.dataUnavailable": {"en":"Records could not be loaded. Refresh to retry.","ko":"기록을 불러오지 못했습니다. 새로 고침으로 다시 조회할 수 있습니다."},
  "dashboard.composition": {"en":"Token composition · 100%","ko":"토큰 구성비 · 100% 기준"},
  "dashboard.compositionBase": {"en":"Input + output: {0} tokens · {1}/{2} runs with both counters","ko":"입력 + 출력 {0}토큰 · 두 값이 기록된 실행 {1}/{2}건"},
  "dashboard.compositionMethod": {"en":"Input + output of the runs that recorded both counters is 100%. Cached input is part of input and is counted once.","ko":"입력과 출력이 모두 기록된 실행의 입력 + 출력을 100%로 봅니다. 캐시 입력은 입력에 들어 있어 한 번만 셉니다."},
  "dashboard.noComposition": {"en":"A percentage requires recorded input and output with a nonzero total.","ko":"입력·출력 기록과 0보다 큰 합계가 있어야 비율을 표시할 수 있습니다."},
  "dashboard.composition.uncached": {"en":"Input excluding cache","ko":"입력 · 캐시 제외"},
  "dashboard.composition.cached": {"en":"Cached input","ko":"캐시 입력"},
  "dashboard.composition.unknownCache": {"en":"Input · cache unknown","ko":"입력 · 캐시 구분 없음"},
  "dashboard.composition.output": {"en":"Output","ko":"출력"},
  "dashboard.analysisLoading": {"en":"Reading recorded activity…","ko":"기록된 활동을 분석하고 있습니다…"},
  "dashboard.analysisUnavailable": {"en":"Analysis records could not be loaded. Refresh to retry.","ko":"분석 기록을 불러오지 못했습니다. 새로 고침으로 다시 조회할 수 있습니다."},
  "dashboard.analysisRefreshFailed": {"en":"Refresh failed. Showing the previous analysis.","ko":"갱신하지 못해 이전 분석을 표시합니다."},
  "dashboard.analysisScope": {"en":"This project · selected period and filters","ko":"이 프로젝트 · 선택한 기간과 필터 기준"},
  "dashboard.referencedSkills": {"en":"Skills referenced","ko":"참조한 스킬"},
  "dashboard.referencedDocuments": {"en":"Documents referenced","ko":"참조한 문서"},
  "dashboard.referenceShare": {"en":"Runs with references","ko":"참조된 실행 비중"},
  "dashboard.referenceBase": {"en":"{0} of {1} readable runs","ko":"기록 확인 실행 {1}건 중 {0}건"},
  "dashboard.referenceRanking": {"en":"Runs referencing each item","ko":"참조 실행 순위"},
  "dashboard.analysisCount": {"en":"{0} records","ko":"{0}건"},
  "dashboard.rankingAll": {"en":"Show all {0}","ko":"전체 {0}개 보기"},
  "dashboard.rankingTop": {"en":"Show top 5","ko":"상위 5개만 보기"},
  "dashboard.resourceTrend": {"en":"Runs with references over time","ko":"기간별 참조 실행 추이"},
  "dashboard.resourceTrendPoint": {"en":"{0} UTC · skills: {1} runs · documents: {2} runs","ko":"{0} UTC · 스킬 참조 {1}건 · 문서 참조 {2}건"},
  "dashboard.resourceTrendNote": {"en":"Runs may reference both. ? indicates missing activity records.","ko":"한 실행이 스킬·문서에 각각 포함될 수 있습니다. ?는 활동 기록이 부족한 구간입니다."},
  "dashboard.analysisPartial": {"en":"Incomplete activity records","ko":"활동 기록 일부 미확인"},
  "dashboard.partialActivities": {"en":"{0} partial activity streams","ko":"이 중 {0}건은 일부 기록"},
  "dashboard.analysisDetails": {"en":"Source records","ko":"상세 근거"},
  "dashboard.analysisClose": {"en":"Close details","ko":"상세 닫기"},
  "dashboard.questionTotal": {"en":"Recorded questions","ko":"확인된 질문"},
  "dashboard.questionLeading": {"en":"Most frequent type","ko":"가장 많은 유형"},
  "dashboard.questionDistribution": {"en":"Question mix · change from previous period","ko":"질문 유형별 비중 · 이전 기간 대비"},
  "dashboard.previousQuestions": {"en":"Previous period: {0}","ko":"이전 기간 {0}건"},
  "dashboard.analysisCompare": {"en":"Previous: {0} · {1} (outline) · {2} pp","ko":"이전 {0}건 · {1} (윤곽선) · {2}%p"},
  "dashboard.analysisPeriods": {"en":"Current {0} / previous {1} · UTC","ko":"현재 {0} / 이전 {1} · UTC"},
  "dashboard.noComparisonPeriod": {"en":"All time · no previous comparison period","ko":"전체 기간 · 이전 기간 비교 없음"},
  "dashboard.noPreviousQuestions": {"en":"No recorded questions in the previous period to compare","ko":"이전 기간에 비교할 질문 기록이 없습니다."},
  "dashboard.previousCoverage": {"en":"Previous requests read: {0}/{1}","ko":"이전 요청 기록 확인 {0}/{1}건"},
  "dashboard.resourceCoverage": {"en":"Readable activity streams: {0}/{1} runs","ko":"활동 기록 확인: 실행 {0}/{1}건"},
  "dashboard.resourceMethod": {"en":"Observed skill calls and document read requests. Reading does not establish application; unobserved activity is not counted.","ko":"기록에서 확인된 스킬 호출과 문서 읽기 요청입니다. 읽기는 실제 적용을 뜻하지 않으며, 확인되지 않은 활동은 집계하지 않습니다."},
  "dashboard.resource.skill": {"en":"Skills","ko":"스킬"},
  "dashboard.resource.document": {"en":"Documents","ko":"문서"},
  "dashboard.resourceCounts": {"en":"{0} runs · {1} reads","ko":"실행 {0}건 · 읽기 {1}회"},
  "dashboard.invocations": {"en":"{0} invocations","ko":"호출 {0}회"},
  "dashboard.noResourceObservations": {"en":"No matching observations. This does not establish that the resource was unused.","ko":"확인된 참조 기록이 없습니다. 사용하지 않았다는 뜻은 아닙니다."},
  "dashboard.questionMethod": {"en":"Each message's primary intent is estimated from text rules. Repeated message IDs are counted once; background continuations are excluded.","ko":"문구 규칙으로 메시지마다 주된 목적을 추정합니다. 같은 메시지는 한 번만 세며 자동 후속 실행은 제외합니다."},
  "dashboard.questionMessages": {"en":"{0} recorded user messages","ko":"기록된 사용자 메시지 {0}건"},
  "dashboard.questionCoverage": {"en":"Requests read: {0}/{1} eligible runs","ko":"요청 기록 확인: 대상 실행 {0}/{1}건"},
  "dashboard.noQuestions": {"en":"No user messages available for these filters.","ko":"선택한 조건에서 분석할 사용자 메시지가 없습니다."},
  "dashboard.question.debugging": {"en":"Troubleshooting","ko":"문제 해결"},
  "dashboard.question.research": {"en":"Research","ko":"자료조사"},
  "dashboard.question.review": {"en":"Review & testing","ko":"검토·검사"},
  "dashboard.question.design": {"en":"Design & planning","ko":"설계·기획"},
  "dashboard.question.documentation": {"en":"Writing & summaries","ko":"문서·요약"},
  "dashboard.question.operations": {"en":"Operations & releases","ko":"운영·배포"},
  "dashboard.question.implementation": {"en":"Implementation","ko":"구현·변경"},
  "dashboard.question.unclassified": {"en":"Unclassified","ko":"미분류"},
  "dashboard.filter.provider": {"en": "Provider", "ko": "공급자"},
  "dashboard.filter.model": {"en": "Model", "ko": "모델"},
  "dashboard.filter.from": {"en": "From (UTC)", "ko": "시작일 (UTC)"},
  "dashboard.filter.to": {"en": "To (UTC)", "ko": "종료일 (UTC)"},
  "dashboard.filter.unit": {"en": "Interval", "ko": "시간 단위"},
  "dashboard.inputTokens": {"en": "Input tokens", "ko": "입력 토큰"},
  "dashboard.outputTokens": {"en": "Output tokens", "ko": "출력 토큰"},
  "dashboard.cachedInputTokens": {"en": "Cached input tokens", "ko": "캐시 입력 토큰"},
  "dashboard.cacheSubset": {"en": "Included in input tokens", "ko": "입력 토큰에 포함"},
  "dashboard.accounts": {"en": "Account usage", "ko": "계정 사용량"},
  "dashboard.accountsRemaining": {"en": "Remaining account quota", "ko": "계정 남은량"},
  "dashboard.accountScope": {"en": "Current signed-in accounts · all projects", "ko": "현재 로그인한 계정 · 전체 프로젝트 기준"},
  "dashboard.accountScopeCompact": {"en": "Signed-in accounts · all projects", "ko": "로그인 계정 · 전체 프로젝트"},
  "dashboard.accountGroup": {"en": "Provider / quota group", "ko": "공급자 / 한도 그룹"},
  "dashboard.resetPassed": {"en": "Reset time passed", "ko": "초기화 시각 경과"},
  "dashboard.projectUsage": {"en": "This project's usage", "ko": "이 프로젝트의 사용량"},
  "dashboard.quotaGroup": {"en": "Quota group", "ko": "한도 그룹"},
  "dashboard.quotaWindow": {"en": "Window", "ko": "기간"},
  "dashboard.used": {"en": "Used", "ko": "사용률"},
  "dashboard.remaining": {"en": "Remaining", "ko": "잔여율"},
  "dashboard.quota.display": {"en": "Quota display", "ko": "한도 표시"},
  "dashboard.quota.used": {"en": "Used", "ko": "사용량"},
  "dashboard.quota.remaining": {"en": "Remaining", "ko": "남은량"},
  "dashboard.resets": {"en": "Resets", "ko": "초기화 시각"},
  "dashboard.checked": {"en": "Checked {0}", "ko": "조회 {0}"},
  "dashboard.quota.week": {"en": "Weekly", "ko": "주간"},
  "dashboard.quota.fiveHour": {"en": "5 hours", "ko": "5시간"},
  "dashboard.quota.weekLimit": {"en": "Weekly limit", "ko": "주간 한도"},
  "dashboard.quota.fiveHourLimit": {"en": "5-hour limit", "ko": "5시간 한도"},
  "dashboard.quota.unlimited": {"en": "No limit", "ko": "제한 없음"},
  "dashboard.quota.unknown": {"en": "Unknown", "ko": "확인 불가"},
  "dashboard.refreshing": {"en": "Refreshing…", "ko": "갱신 중…"},
  "dashboard.quota.minutes": {"en": "{0} min", "ko": "{0}분"},
  "dashboard.accountTrend": {"en": "Token activity by provider", "ko": "공급자별 토큰 추이"},
  "dashboard.accountTokens": {"en": "Total token usage: {0}", "ko": "토큰 사용량 합계: {0}"},
  "dashboard.localHistory": {"en": "local records across projects on this host", "ko": "이 호스트의 전체 프로젝트 기록"},
  "dashboard.providerHistory": {"en": "provider-reported daily records", "ko": "공급자가 제공한 일별 기록"},
  "dashboard.historyPartial": {"en": "Only available token records are included; missing or unreadable records remain unknown.", "ko": "확인된 토큰 기록만 합산합니다. 없거나 읽지 못한 기록은 미확인으로 표시합니다."},
  "dashboard.account.issue.missing-cli": {"en": "CLI not found", "ko": "CLI를 찾지 못했습니다"},
  "dashboard.account.issue.not-signed-in": {"en": "Sign-in required", "ko": "로그인이 필요합니다"},
  "dashboard.account.issue.unsupported": {"en": "Unavailable with this authentication or CLI version", "ko": "현재 인증 방식 또는 CLI 버전에서 지원하지 않습니다"},
  "dashboard.account.issue.no-data": {"en": "No account values provided", "ko": "제공된 계정 값이 없습니다"},
  "dashboard.account.issue.fetch-failed": {"en": "Could not retrieve account usage", "ko": "계정 사용량을 조회하지 못했습니다"},
  "dashboard.account.stale": {"en": "Latest check failed", "ko": "최신 조회 실패"},
  "dashboard.account.lastSuccess": {"en": "Last success {0}", "ko": "마지막 성공 {0}"},
  "dashboard.account.lastSuccessUnknown": {"en": "Last success unknown", "ko": "마지막 성공 시각 미확인"},
  "dashboard.partialBars": {"en": "Striped bars have incomplete usage records.", "ko": "사선 막대는 일부 기록의 사용량만 확인된 구간입니다."},
  "dashboard.custom": {"en": "Custom range", "ko": "기간 지정"},
  "dashboard.allProviders": {"en": "All providers", "ko": "전체 공급자"},
  "dashboard.allModels": {"en": "All models", "ko": "전체 모델"},
  "dashboard.unit.hour": {"en": "Hourly", "ko": "시간별"},
  "dashboard.unit.day": {"en": "Daily", "ko": "일별"},
  "dashboard.unit.month": {"en": "Monthly", "ko": "월별"},
  "dashboard.trend": {"en": "Usage over time", "ko": "사용량 추이"},
  "dashboard.chartMetric": {"en": "Metric", "ko": "지표"},
  "dashboard.chartLabel": {"en": "{0} over time; select a bar to open matching logs", "ko": "{0} 추이, 막대를 선택하면 해당 로그로 이동합니다."},
  "dashboard.emptyUsage": {"en": "No usage records match these filters.", "ko": "선택한 조건에 해당하는 사용량 기록이 없습니다."},
  "dashboard.noDatedRecords": {"en": "No records have a recorded start time.", "ko": "시작 시간이 기록된 데이터가 없습니다."},
  "dashboard.noMeasuredTokens": {"en": "No measured tokens for this metric.", "ko": "이 지표의 토큰 계측 기록이 없습니다."},
  "dashboard.undated": {"en": "{0} undated records are included in totals but cannot appear on the time chart.", "ko": "시간이 없는 {0}개 기록은 합계에 포함되며 추이에서는 제외됩니다."},
  "dashboard.utc": {"en": "UTC", "ko": "UTC"},
  "dashboard.breakdown": {"en": "Usage by provider and model", "ko": "공급자·모델별 사용량"},
  "dashboard.tableLabel": {"en": "Usage by provider and model; scroll horizontally for more columns", "ko": "공급자·모델별 사용량 표, 가로 스크롤로 추가 열 보기"},
  "dashboard.records": {"en": "Run records", "ko": "실행 기록"},
  "dashboard.recordCount": {"en": "{0} run records in this selection", "ko": "선택한 조건의 실행 기록 {0}건"},
  "dashboard.coverage": {"en": "{0}/{1} records fully measured", "ko": "전체 계측 기록 {0}/{1}건"},
  "dashboard.previousPeriod": {"en": "vs previous period", "ko": "이전 기간 대비"},
  "dashboard.previousZero": {"en": "Previous period: 0", "ko": "이전 기간 0"},
  "dashboard.unchanged": {"en": "No change from previous period", "ko": "이전 기간과 동일"},
  "dashboard.partialSources": {"en": "{0} sources could not be read; available records are shown.", "ko": "읽지 못한 기록이 {0}건 있습니다. 확인된 기록으로 집계합니다."},
  "logs.scope.clear": {"en": "Clear filters", "ko": "조건 해제"},
  "logs.scope.period": {"en": "Run starts {0} – {1} UTC", "ko": "실행 시작 {0} ~ {1} UTC"},

  "dashboard.request": {"en":"Open request","ko":"요청 보기"},
  "dashboard.untitled": {"en": "Untitled run", "ko": "제목 없는 실행"},
  "dashboard.reasonUnknown": {"en": "No failure reason was recorded. Open the logs to investigate.", "ko": "실패 사유가 기록되지 않았습니다. 로그에서 확인하실 수 있습니다."},
  "dashboard.decisionNeeded": {"en": "A decision is required. Open the chat to review the question.", "ko": "사용자님 결정이 필요합니다. 채팅에서 질문을 확인하실 수 있습니다."},
  "dashboard.noSummary": {"en": "No result summary was recorded.", "ko": "기록된 결과 요약이 없습니다."},
  "dashboard.reviewError": {"en": "Review error", "ko": "오류 확인"},
  "dashboard.reviewDecision": {"en": "Review decision", "ko": "결정 확인"},
  "dashboard.runDetails": {"en": "Details", "ko": "상세"},
  "dashboard.agentId": {"en": "Agent ID", "ko": "에이전트 ID"},
  "dashboard.runId": {"en": "Run ID", "ko": "실행 ID"},
  "dashboard.overviewLabel": {"en": "Run overview", "ko": "실행 현황"},
  "dashboard.totalRuns": {"en": "All runs", "ko": "전체 실행"},
  "dashboard.partialUsage": {"en": "Partial records", "ko": "일부 기록"},

  "dashboard.starting": {"en": "Starting", "ko": "시작 중"},
  "dashboard.accepted": {"en": "Accepted", "ko": "접수됨"},
  "dashboard.updated": {"en": "Run records are up to date.", "ko": "실행 기록이 최신 상태입니다."},

  "dashboard.tab": {"en": "Dashboard", "ko": "대시보드"},
  "dashboard.active": {"en": "In progress", "ko": "진행 상황"},
  "dashboard.attention": {"en": "Needs attention", "ko": "확인 필요"},
  "dashboard.recent": {"en": "Recent results", "ko": "최근 결과"},
  "dashboard.usage": {"en": "Usage summary", "ko": "사용량 요약"},
  "dashboard.noActive": {"en": "No runs in progress.", "ko": "진행 중인 실행이 없습니다."},
  "dashboard.noAttention": {"en": "No items need attention.", "ko": "확인이 필요한 항목이 없습니다."},
  "dashboard.noResults": {"en": "No recorded results yet.", "ko": "아직 기록된 결과가 없습니다."},
  "dashboard.latest": {"en": "Latest run per agent.", "ko": "담당자·보조자별 최신 실행 기준입니다."},
  "dashboard.chat": {"en": "Open chat", "ko": "채팅 열기"},
  "dashboard.result": {"en": "Open result", "ko": "결과 열기"},
  "dashboard.period": {"en": "Period (UTC)", "ko": "기간 (UTC)"},
  "dashboard.all": {"en": "All time", "ko": "전체 기간"},
  "dashboard.today": {"en": "Today", "ko": "오늘"},
  "dashboard.week": {"en": "Last 7 days", "ko": "최근 7일"},
  "dashboard.month": {"en": "Last 30 days", "ko": "최근 30일"},
  "dashboard.details": {"en": "View usage details", "ko": "사용량 상세 보기"},
  "dashboard.overview": {"en": "Back to dashboard", "ko": "대시보드로 돌아가기"},
  "dashboard.more": {"en": "Show all {0} results", "ko": "결과 {0}건 모두 보기"},
  "dashboard.fewer": {"en": "Show fewer", "ko": "간략히 보기"},
  "dashboard.partial": {"en": "Some sources could not be read ({0}). Details are available in usage.", "ko": "일부 기록을 읽지 못했습니다({0}건). 사용량 상세에서 확인하실 수 있습니다."},
  "dashboard.accounting": {"en": "Reported tokens only. Coverage shows runs with all attempts measured / runs with any measurement. Unmeasured runs are excluded from sums.", "ko": "공급자가 보고한 토큰만 집계합니다. 계측은 전체 시도 확인 실행 수/일부라도 확인된 실행 수입니다. 미계측 실행은 합계에서 제외됩니다."},

  "messageFlow.tab": {"en": "Owner", "ko": "담당자"},
  "chat.fork.action": {"en":"Continue in a new chat from here", "ko":"여기서 새 채팅으로 분기"},
  "chat.fork.title": {"en":"{0} (fork)", "ko":"{0} (분기)"},
  "chat.fork.failed": {"en":"Could not fork the conversation: {0}", "ko":"대화를 분기하지 못했습니다: {0}"},
  "chat.rewind.action": {"en":"Rewind to before this question", "ko":"이 질문 전으로 되돌리기"},
  "chat.rewind.unavailable": {"en":"This question cannot be rewound in this session.", "ko":"이 세션에서는 이 질문을 되돌릴 수 없습니다."},
  "chat.rewind.failed": {"en":"Could not rewind: {0}", "ko":"되돌리지 못했습니다: {0}"},
  "chat.rewind.confirm": {"en":"Rewind to before this question?", "ko":"이 질문 전으로 되돌릴까요?"},
  "chat.rewind.files": {"en":"Files: {0} return to their state before this question.", "ko":"파일: {0}개를 이 질문 전 상태로 되돌립니다."},
  "chat.rewind.files.none": {"en":"Files: this session changed nothing that needs restoring.", "ko":"파일: 되돌릴 변경이 없습니다."},
  "chat.rewind.files.unavailable": {"en":"Files cannot be rewound: {0}", "ko":"파일은 되돌릴 수 없습니다: {0}"},
  "chat.rewind.conflicts": {"en":"{0} changed again elsewhere afterwards and stay as they are:", "ko":"이후 다른 곳에서 다시 바뀐 파일 {0}개는 그대로 둡니다:"},
  "chat.rewind.limitation": {"en":"This question has only Claude's own checkpoint: files changed by shell commands stay.", "ko":"이 질문은 Claude 자체 체크포인트만 있어 셸 명령으로 바뀐 파일은 되돌리지 않습니다."},
  "chat.rewind.conversation": {"en":"Conversation: this question and the {0} turns from it leave the conversation; their records stay.", "ko":"대화: 이 질문부터 {0}개 차례를 대화에서 뺍니다. 기록은 남습니다."},
  "chat.rewind.conversation.unavailable": {"en":"The conversation cannot be rewound: {0}", "ko":"대화는 되돌릴 수 없습니다: {0}"},
  "chat.rewind.undoable": {"en":"Afterwards, \"Undo rewind\" in the notification restores the current state.", "ko":"되돌린 뒤 알림의 '되돌리기 취소'로 지금 상태를 다시 복구할 수 있습니다."},
  "chat.rewind.both": {"en":"Rewind files and conversation", "ko":"파일과 대화 되돌리기"},
  "chat.rewind.conversationOnly": {"en":"Rewind conversation only", "ko":"대화만 되돌리기"},
  "chat.rewind.filesOnly": {"en":"Rewind files only", "ko":"파일만 되돌리기"},
  "chat.rewind.nothing": {"en":"There is nothing to rewind for this question.", "ko":"이 질문에서 되돌릴 것이 없습니다."},
  "chat.rewind.more": {"en":"and {0} more", "ko":"외 {0}개"},
  "chat.rewind.change.A": {"en":"added file removed", "ko":"추가된 파일 삭제"},
  "chat.rewind.change.M": {"en":"earlier content", "ko":"이전 내용으로"},
  "chat.rewind.change.D": {"en":"deleted file restored", "ko":"삭제된 파일 복구"},
  "chat.rewind.done": {"en":"Rewound: {0} files, {1} turns left the conversation.", "ko":"되돌렸습니다: 파일 {0}개, 대화에서 뺀 차례 {1}개."},
  "chat.rewind.reason.busy": {"en":"Wait until the running work finishes.", "ko":"실행 중인 작업이 끝난 뒤 되돌릴 수 있습니다."},
  "chat.rewind.reason.noCheckpoint": {"en":"This question has no file checkpoint (it ran before checkpoints existed or outside a Git repository).", "ko":"이 질문에는 파일 체크포인트가 없습니다(체크포인트 이전 실행이거나 Git 저장소 밖)."},
  "chat.rewind.reason.stale": {"en":"This question is no longer in the current conversation.", "ko":"이 질문은 현재 대화에 없습니다."},
  "chat.rewind.reason.goal": {"en":"Pause or cancel the active Goal first.", "ko":"진행 중인 Goal을 멈추거나 취소한 뒤 되돌릴 수 있습니다."},
  "chat.rewind.reason.undone": {"en":"This rewind was already undone.", "ko":"이미 복구한 되돌리기입니다."},
  "chat.rewind.reason.conversationChanged": {"en":"The conversation changed again after the rewind.", "ko":"되돌린 뒤 대화가 다시 바뀌었습니다."},
  "chat.rewind.reason.sentSince": {"en":"A question was sent after the rewind.", "ko":"되돌린 뒤 새 질문을 보냈습니다."},
  "chat.rewind.reason.notRewound": {"en":"The conversation was not rewound.", "ko":"대화는 되돌리지 않았습니다."},
  "chat.undo.action": {"en":"Undo rewind", "ko":"되돌리기 취소"},
  "chat.undo.confirm": {"en":"Restore the state before the rewind?", "ko":"되돌리기 전 상태로 복구할까요?"},
  "chat.undo.confirm.action": {"en":"Restore", "ko":"복구"},
  "chat.undo.files": {"en":"Files: {0} return to their state before the rewind.", "ko":"파일: {0}개를 되돌리기 전 상태로 복구합니다."},
  "chat.undo.conflicts": {"en":"{0} changed again after the rewind and stay as they are:", "ko":"되돌린 뒤 다시 바뀐 파일 {0}개는 그대로 둡니다:"},
  "chat.undo.conversation": {"en":"Conversation: continues from before the rewind.", "ko":"대화: 되돌리기 전 대화를 이어 갑니다."},
  "chat.undo.change.A": {"en":"added again", "ko":"다시 추가"},
  "chat.undo.change.M": {"en":"content before the rewind", "ko":"되돌리기 전 내용으로"},
  "chat.undo.change.D": {"en":"removed again", "ko":"다시 삭제"},
  "chat.undo.nothing": {"en":"There is nothing to restore.", "ko":"복구할 것이 없습니다."},
  "chat.undo.done": {"en":"Restored the state before the rewind: {0} files, {1} conversations.", "ko":"되돌리기 전 상태로 복구했습니다: 파일 {0}개, 대화 {1}개."},
  "chat.undo.failed": {"en":"Could not undo the rewind: {0}", "ko":"되돌리기를 취소하지 못했습니다: {0}"},
  "chat.edit.action": {"en":"Edit message", "ko":"메시지 수정"},
  "chat.regenerate.action": {"en": "Generate again", "ko": "다시 생성"},
  "ui.copy.table": {"en": "Copy table as Markdown", "ko": "표를 Markdown으로 복사"},
  "chat.edit.send": {"en":"Resend from here", "ko":"이 시점부터 재전송"},
  "chat.edit.cancel": {"en":"Cancel", "ko":"취소"},
  "comment.add": {"en":"Comment on this block","ko":"이 부분에 의견 달기"},
  "comment.input": {"en":"Comment","ko":"의견"},
  "comment.submit": {"en":"Add","ko":"추가"},
  "comment.cancel": {"en":"Cancel","ko":"취소"},
  "comment.save": {"en":"Save","ko":"저장"},
  "comment.edit": {"en":"Edit comment","ko":"의견 고치기"},
  "comment.remove": {"en":"Remove comment","ko":"의견 빼기"},
  "comment.count": {"en":"{0} comments","ko":"의견 {0}개"},
  "comment.source.helper": {"en":"Result of helper {0}","ko":"보조자 {0}의 결과"},
  "chat.edit.busy": {"en":"Enter a message and wait for pending requests to finish.", "ko":"메시지를 입력하고 진행 중인 요청이 끝난 뒤 다시 전송해 주세요."},
  "chat.edit.unavailable": {"en":"This message cannot be edited in this session.", "ko":"이 세션에서는 해당 메시지를 수정할 수 없습니다."},
  "chat.fork.unavailable": {"en":"This chat cannot be forked yet.", "ko":"이 채팅은 아직 분기할 수 없습니다."},
  "messageFlow.openCenter": {"en":"Open in control center", "ko":"컨트롤 센터에서 보기"},
  "messageFlow.empty": {"en": "No owner activity observed yet.", "ko": "아직 확인된 담당자 활동이 없습니다."},
  "messageFlow.relatedTurn": {"en":"Related conversation", "ko":"관련 질의응답"},
  "messageFlow.relatedGroup": {"en":"Related conversation group", "ko":"관련 질의응답 묶음"},
  "ownerFlow.back": {"en": "← Back", "ko": "← 뒤로"},
  "ownerFlow.backLabel": {"en": "Back to the request list", "ko": "요청 목록으로 돌아가기"},
  "ownerFlow.filter.status": {"en": "Status", "ko": "상태"},
  "ownerFlow.filter.period": {"en": "Period", "ko": "기간"},
  "ownerFlow.filter.from": {"en": "From", "ko": "시작일"},
  "ownerFlow.filter.to": {"en": "To", "ko": "종료일"},
  "ownerFlow.filter.search": {"en": "Search", "ko": "검색"},
  "ownerFlow.filter.sessionCount": {"en": "Owner sessions", "ko": "담당자 세션 수"},
  "ownerFlow.filter.perSession": {"en": "Questions per session", "ko": "세션당 질의 수"},
  "ownerFlow.pathCount": {"en": "{0} tasks · {1} runs", "ko": "작업 {0} · 수행 기록 {1}"},
  "ownerFlow.ownerName": {"en": "Owner", "ko": "담당자"},
  "ownerFlow.fold": {"en": "Fold the questions of {0}", "ko": "{0}의 질문 접기"},
  "ownerFlow.unfold": {"en": "Unfold the questions of {0}", "ko": "{0}의 질문 펼치기"},
  "ownerFlow.sessionCounts": {"en": "{0} questions · {1} delegated", "ko": "질문 {0} · 위임 {1}"},
  "ownerFlow.kind.assignment": {"en": "Assignment", "ko": "분배"},
  "ownerFlow.distribution.delegated": {"en": "delegated {0} · {1} helpers", "ko": "위임 {0}건 · 보조자 {1}"},
  "ownerFlow.distribution.unrouted": {"en": "not distributed · no session yet", "ko": "미분배 · 세션 배정 전"},
  "ownerFlow.distribution.assigned": {"en": "session assigned · not started", "ko": "세션 배정 · 실행 전"},
  "ownerFlow.distribution.noRun": {"en": "session assigned · no run recorded", "ko": "세션 배정 · 실행 기록 없음"},
  "ownerFlow.distribution.noEvidence": {"en": "no distribution record", "ko": "분배 근거 없음"},
  "ownerFlow.distribution.working": {"en": "owner working · nothing delegated yet", "ko": "담당자 처리 중 · 위임 기록 없음"},
  "ownerFlow.distribution.none": {"en": "nothing delegated", "ko": "위임 기록 없음"},
  "ownerFlow.distribution.direct": {"en": "answered directly · nothing delegated", "ko": "직접 답변 · 위임 기록 없음"},
  "ownerFlow.noMatches": {"en": "No matching flows", "ko": "조건에 맞는 흐름이 없습니다."},
  "ownerFlow.invalidPeriod": {"en": "Check the date range", "ko": "시작일과 종료일을 확인해 주세요."},
  "ownerFlow.diagram": {"en":"Request processing flow", "ko":"요청 처리 흐름"},
  "ownerFlow.details": {"en":"Details", "ko":"상세"},
  "ownerFlow.attention": {"en":"Answer needed", "ko":"답변 필요"},
  "ownerFlow.state": {"en":"State", "ko":"상태"},
  "ownerFlow.activity": {"en":"Activity / result", "ko":"현재 활동 · 결과"},
  "ownerFlow.wait": {"en":"Waiting for", "ko":"대기 이유"},
  "ownerFlow.identity": {"en":"ID", "ko":"ID"},
  "ownerFlow.updated": {"en":"Last observed", "ko":"마지막 확인"},
  "ownerFlow.openChat": {"en":"Open conversation", "ko":"대화 열기"},
  "ownerFlow.kind.request": {"en":"Request", "ko":"요청"},
  "ownerFlow.kind.report": {"en":"Result report", "ko":"결과 보고"},
  "ownerFlow.report": {"en": "Helper result", "ko": "보조자 결과"},
  "ownerFlow.kind.router": {"en":"Routing", "ko":"분배"},
  "ownerFlow.kind.owner": {"en": "Owner", "ko": "담당자"},
  "ownerFlow.kind.task": {"en":"Assigned task", "ko":"위임 작업"},
  "ownerFlow.kind.performer": {"en": "Helper", "ko": "보조자"},
  "ownerFlow.kind.verification": {"en":"Helper · Verify", "ko":"보조자 · 검증"},
  "ownerFlow.kind.output": {"en":"Response", "ko":"답변"},
  "ownerFlow.kind.question": {"en":"Question", "ko":"사용자 질문"},
  "ownerFlow.status.running": {"en":"In progress", "ko":"진행 중"},
  "ownerFlow.status.waiting": {"en":"Waiting", "ko":"대기"},
  "ownerFlow.status.failed": {"en":"Failed", "ko":"실패"},
  "ownerFlow.status.cancelled": {"en":"Cancelled", "ko":"취소"},
  "ownerFlow.status.completed": {"en":"Completed", "ko":"완료"},
  "ownerFlow.status.unknown": {"en":"Unconfirmed", "ko":"상태 미확인"},
  "ownerFlow.phase.queued": {"en":"Queued", "ko":"실행 대기"},
  "ownerFlow.phase.input": {"en":"Input needed", "ko":"입력 필요"},
  "runState.released": {"en":"Ended unanswered", "ko":"응답 없이 종료"},
  "ownerFlow.phase.delivered": {"en":"Answer delivered", "ko":"답변 전달"},
  "ownerFlow.phase.performers": {"en": "Helpers working", "ko": "수행 중"},
  "ownerFlow.phase.report": {"en":"Report pending", "ko":"보고 대기"},
  "ownerFlow.next": {"en":"Next", "ko":"다음 행동"},
  "ownerFlow.reason": {"en":"Why", "ko":"현재 이유"},
  "ownerFlow.original": {"en":"Original request", "ko":"요청 원문"},
  "ownerFlow.correction": {"en":"Latest correction", "ko":"최신 정정"},
  "requests.stalled": {"en":"Stalled", "ko":"정체"},
  "requests.reason.interview-preparing": {"en":"the owner is preparing the interview", "ko":"담당자가 인터뷰 준비 중"},
  "requests.reason.interview-answer": {"en":"interview · your answer is next", "ko":"인터뷰 · 사용자 답변 차례"},
  "requests.reason.planning-organizing": {"en":"the owner is organizing the plan", "ko":"담당자가 기획 내용 정리 중"},
  "requests.reason.planning-input": {"en":"planning · add or confirm when ready", "ko":"기획 · 사용자 추가 입력·정리 차례"},
  "requests.reason.planning-run": {"en":"the run is planning before work", "ko":"작업 전 계획 수립 중"},
  "requests.action.close": {"en":"Close", "ko":"종료 표시"},
  "requests.next.user": {"en":"Next: you", "ko":"다음: 사용자"},
  "requests.next.owner": {"en":"Next: owner", "ko":"다음: 담당자"},
  "requests.next.router": {"en": "Next: owner", "ko": "다음: 담당자"},
  "requests.next.output": {"en":"Next: answer delivery", "ko":"다음: 답변 전달"},
  "requests.next.performer": {"en":"Next: helper", "ko":"다음: 보조자"},
  "requests.next.none": {"en":"Nothing pending", "ko":"남은 행동 없음"},
  "requests.next.unknown": {"en":"Next: unconfirmed", "ko":"다음: 확인 불가"},
  "requests.reason.routing": {"en":"choosing a session", "ko":"세션 배정 중"},
  "requests.reason.output-queued": {"en":"result awaiting output delivery", "ko":"결과 출력 차례"},
  "requests.reason.output-processing": {"en":"delivering the answer", "ko":"답변을 전달하는 중"},
  "requests.reason.queued": {"en":"waiting for a free session", "ko":"세션 실행 대기"},
  "requests.reason.no-run-recorded": {"en":"no run recorded · it starts only when you send it again", "ko":"실행 기록 없음 · 다시 보내야 시작됩니다"},
  "requests.reason.routing-failed": {"en":"routing failed", "ko":"배정 실패"},
  "requests.reason.start-failed": {"en":"the session did not take it · send it again to retry", "ko":"세션 전달 실패 · 다시 보내야 실행됩니다"},
  "requests.reason.insufficient-evidence": {"en":"only a saved observation · the runtime record was not found yet", "ko":"저장된 관찰만 있음 · 실행 기록 확인 전"},
  "requests.reason.answer-pending-start": {"en":"answer sent · its run has not started", "ko":"답변 전송됨 · 실행 시작 전"},
  "requests.reason.correction-pending-start": {"en":"correction sent · its run has not started", "ko":"정정 전송됨 · 실행 시작 전"},
  "requests.reason.owner-running": {"en":"the owner is working on it", "ko":"담당자 처리 중"},
  "requests.reason.decision": {"en":"the owner asks you", "ko":"담당자가 답변을 기다림"},
  "requests.reason.performer-decision": {"en":"a helper asks you", "ko":"보조자가 답변을 기다림"},
  "requests.reason.performer-running": {"en":"helpers are working", "ko":"보조자 작업 중"},
  "requests.reason.performer-queued": {"en":"delegated work is queued", "ko":"위임 작업 대기"},
  "requests.reason.awaiting-report": {"en":"work finished · waiting for the owner's report", "ko":"수행 완료 · 담당자 보고 대기"},
  "requests.reason.report-running": {"en":"the owner is reporting the results", "ko":"담당자가 결과 정리 중"},
  "requests.reason.report-failed": {"en":"the result report failed", "ko":"결과 보고 실패"},
  "requests.reason.run-failed": {"en":"the run failed", "ko":"실행 실패"},
  "requests.reason.answer-delivered": {"en":"answer delivered · confirm it was done", "ko":"답변 전달됨 · 반영 여부 확인 필요"},
  "requests.reason.result-reported": {"en":"results reported · confirm they were applied", "ko":"결과 보고됨 · 반영 여부 확인 필요"},
  "requests.reason.confirmed": {"en":"you confirmed the result", "ko":"사용자 확인 완료"},
  "requests.reason.cancelled": {"en":"cancelled", "ko":"취소됨"},
  "requests.correction": {"en":"Latest correction: {0}", "ko":"최신 정정: {0}"},
  "requests.answer": {"en":"Your answer: {0}", "ko":"사용자 답변: {0}"},
  "requests.action.chat": {"en":"Open in chat", "ko":"대화로 이동"},
  "requests.action.answer": {"en":"Answer", "ko":"답변하기"},
  "requests.action.acknowledge": {"en":"Confirm done", "ko":"확인 완료"},
  "docsGit.noRepository": {"en":"This project has no Git repository. Agent Factory keeps project documents in docs/. Create a repository?", "ko":"이 프로젝트에는 Git 저장소가 없습니다. Agent Factory는 프로젝트 문서를 docs/에 보관합니다. 저장소를 만들까요?"},
  "docsGit.createRepository": {"en":"Create repository", "ko":"저장소 만들기"},
  "docsGit.later": {"en":"Later", "ko":"나중에"},
  "docsGit.choose": {"en":"How should Git keep this project's docs/ folder? Lesson records and per-run test bundles always stay local.", "ko":"이 프로젝트의 docs/ 폴더를 Git에서 어떻게 관리할까요? 교훈 기록과 테스트 실행 묶음은 항상 로컬에만 둡니다."},
  "docsGit.mode.project": {"en":"With the project", "ko":"프로젝트 저장소에 함께"},
  "docsGit.mode.separate": {"en":"Separate repository", "ko":"별도 저장소"},
  "docsGit.mode.local": {"en":"Local only", "ko":"로컬에만"},
  "docsGit.trackedIgnored": {"en":"{0} files already in Git are now excluded. Remove them from Git tracking? The files stay on disk.", "ko":"이미 Git에 올라간 파일 {0}개가 이제 제외 대상입니다. Git 추적에서 뺄까요? 파일은 디스크에 그대로 남습니다."},
  "docsGit.conflict": {"en":"docs/ is set to stay with the project, but line {1} of {0} ('{2}') still keeps it out of Git. Remove that line?", "ko":"docs/를 프로젝트 저장소에 함께 두도록 정했지만 {0} {1}번째 줄의 '{2}' 규칙 때문에 Git에 올라가지 않습니다. 이 줄을 지울까요?"},
  "docsGit.conflict.external": {"en":"docs/ is set to stay with the project, but the rule '{2}' in {0} (outside the project's .gitignore files) still keeps it out of Git. Edit that file yourself, or keep docs/ local.", "ko":"docs/를 프로젝트 저장소에 함께 두도록 정했지만 프로젝트 밖 설정인 {0}의 '{2}' 규칙 때문에 Git에 올라가지 않습니다. 그 파일을 직접 고치시거나 로컬에만 두는 방식으로 바꿔 주십시오."},
  "docsGit.conflict.remove": {"en":"Remove line", "ko":"줄 지우기"},
  "docsGit.conflict.local": {"en":"Keep docs local", "ko":"로컬에만 두기"},
  "docsGit.untrack": {"en":"Stop tracking", "ko":"추적 해제"},
  "requests.chatClosed": {"en":"This conversation is no longer available.", "ko":"대화를 찾을 수 없습니다."},
  "requests.notLoaded": {"en":"The original message is not loaded in this chat.", "ko":"원문이 이 대화에 아직 불러와지지 않았습니다."},
  "ownerFlow.edge.routing": {"en":"Routing", "ko":"분배"},
  "ownerFlow.edge.assigned": {"en":"Assigned", "ko":"배정"},
  "ownerFlow.edge.accepted": {"en":"Received", "ko":"접수"},
  "ownerFlow.edge.delegated": {"en":"Delegated", "ko":"위임"},
  "ownerFlow.edge.result": {"en":"Recorded result", "ko":"결과 기록"},
  "ownerFlow.edge.answer": {"en":"Response", "ko":"답변 전달"},
  "ownerFlow.edge.question": {"en":"Question", "ko":"질문"},
  "messageFlow.sessionError": {"en":"Session observation error", "ko":"세션 확인 오류"},
  "messageFlow.queueOwner": {"en":"Each message keeps its execution settings and waits for its assigned session.", "ko":"메시지별 실행 설정을 유지하며, 배정된 세션의 차례를 기다립니다."},
  "messageFlow.queueDecision": {"en":"Queued messages are preserved while waiting for your decision.", "ko":"사용자님의 결정을 기다리는 동안 대기 메시지를 보존합니다."},
  "messageFlow.details": {"en": "Message processing path", "ko": "메시지 처리 경로"},
  "messageFlow.router": {"en": "Router", "ko": "분배"},
  "messageFlow.session": {"en": "Session", "ko": "세션"},
  "messageFlow.output": {"en": "Output", "ko": "출력"},
  "messageFlow.state.waiting": {"en": "Waiting", "ko": "대기"},
  "messageFlow.state.running": {"en": "Running", "ko": "진행 중"},
  "messageFlow.state.completed": {"en": "Completed", "ko": "완료"},
  "messageFlow.state.skipped": {"en": "Not used", "ko": "미사용"},
  "messageFlow.state.failed": {"en": "Failed", "ko": "실패"},
  "messageFlow.state.cancelled": {"en": "Cancelled", "ko": "취소"},
  "messageFlow.state.unknown": {"en": "Unconfirmed", "ko": "미확인"},
  "messageFlow.state.not-started": {"en": "Not started", "ko": "미실행"},
  "messageFlow.state.needs-human-decision": {"en": "Decision needed", "ko": "응답 필요"},
  "messageFlow.state.conflict": {"en": "Conflicting records", "ko": "기록 불일치"},
  "messageFlow.state.combined": {"en": "Combined answer shown", "ko": "통합 답변 표시"},
  "messageFlow.state.original": {"en": "Original shown", "ko": "원본 표시"},
  "messageFlow.state.streaming": {"en": "Streaming", "ko": "출력 중"},
  "messageFlow.topic": {"en": "Session topic", "ko": "세션 주제"},
  "messageFlow.selection": {"en": "Selection", "ko": "선택"},
  "messageFlow.existing": {"en": "Existing session", "ko": "기존 세션"},
  "messageFlow.new": {"en": "New session", "ko": "새 세션"},
  "messageFlow.free": {"en": "Free session", "ko": "유휴 세션"},
  "messageFlow.assigned": {"en": "Assigned", "ko": "배정 완료"},
  "messageFlow.assignedTo": {"en": "Assigned to {0}", "ko": "{0}에 배정"},
  "shell.placeholder": {"en": "Run a shell command", "ko": "셸 명령 실행"},
  "shell.mode": {"en": "Shell mode: Enter runs the command, Esc or Backspace on an empty line leaves", "ko": "셸 모드: Enter로 실행, Esc 또는 빈 줄에서 Backspace로 해제"},
  "shell.label": {"en": "Shell command input", "ko": "셸 명령 입력"},
  "shell.user": {"en": "User run", "ko": "사용자 실행"},
  "shell.running": {"en": "Running", "ko": "실행 중"},
  "shell.exit": {"en": "Exit {0}", "ko": "종료 코드 {0}"},
  "shell.signal": {"en": "Ended by {0}", "ko": "{0}로 종료"},
  "shell.stopped": {"en": "Stopped", "ko": "중지됨"},
  "shell.interrupted": {"en": "Interrupted", "ko": "중단됨"},
  "shell.interruptedDetail": {"en": "The chat reloaded while this command ran, so it was stopped.", "ko": "실행 중에 채팅이 다시 열려 명령을 중지했습니다."},
  "shell.startFailed": {"en": "Could not start: {0}", "ko": "시작하지 못함: {0}"},
  "shell.stop": {"en": "Stop", "ko": "중지"},
  "shell.stopLabel": {"en": "Stop this command", "ko": "이 명령 중지"},
  "shell.truncated": {"en": "Output shortened: the start and the last part are kept", "ko": "출력이 길어 앞부분과 끝부분만 보관했습니다"},
  "shell.pending": {"en": "Goes with your next message", "ko": "다음 메시지에 함께 전달"},
  "shell.delivered": {"en": "Sent with a message", "ko": "메시지와 함께 전달됨"},
  "shell.cwd": {"en": "Working folder: {0}", "ko": "작업 폴더: {0}"},
  "shell.unavailable": {"en": "Shell commands cannot run in this view.", "ko": "이 화면에서는 셸 명령을 실행할 수 없습니다."},
  "work.session.view": {"en": "View history", "ko": "기록 보기"},
  "sessionTabs.roomTitle": {"en": "Owners' chat: what the owners of this chat told each other", "ko": "담당자 채팅: 이 채팅의 담당자들이 주고받은 내용"},
  "ownerRoom.back": {"en": "← Back to conversation", "ko": "← 대화로"},
  "ownerRoom.title": {"en": "Owners' room", "ko": "담당자 대화방"},
  "directRoom.title": {"en": "One-to-one", "ko": "1:1 대화"},
  "directRoom.empty": {"en": "No one-to-one messages yet.", "ko": "1:1 대화가 아직 없습니다."},
  "work.owners.toolbar": {"en": "Owner actions", "ko": "담당자 관리"},
  "work.usage.label": {"en": "Weekly left", "ko": "주간 남음"},
  "work.usage.title": {"en": "Weekly usage left by provider", "ko": "공급자별 주간 남은 사용량"},
  "work.usage.left": {"en": "{0}% left", "ko": "{0}% 남음"},
  "work.usage.reset": {"en": "resets {0}", "ko": "{0} 초기화"},
  "work.usage.open": {"en": "Click to open the dashboard", "ko": "누르면 대시보드에서 자세히 봅니다"},
  "ownerRoom.loading": {"en": "Loading the chat…", "ko": "채팅을 불러오는 중…"},
  "ownerRoom.empty": {"en": "What the owners tell each other, and the files they claim, appear here.", "ko": "담당자들이 주고받는 글과 찜·변경 기록이 여기에 쌓입니다."},
  "ownerRoom.unavailable": {"en": "The installed runtime cannot open the owners' chat.", "ko": "설치된 런타임에서 담당자 채팅을 열 수 없습니다."},
  "ownerMentions.stopped.message": {"en": "{0} named {1}, but it was not started: owners already started each other 3 times for your last message. {1} reads it at its next turn.", "ko": "{0}이(가) {1}을(를) 불렀지만 시작하지 않았습니다. 사용자님의 마지막 메시지 이후 담당자끼리 이미 3번 서로 시작했습니다. {1}은(는) 다음 차례에 읽습니다."},
  "ownerMentions.stopped.pair": {"en": "{0} named {1}, but it was not started: these two owners already started each other 5 times in 10 minutes. {1} reads it at its next turn.", "ko": "{0}이(가) {1}을(를) 불렀지만 시작하지 않았습니다. 두 담당자가 10분 안에 이미 5번 서로 시작했습니다. {1}은(는) 다음 차례에 읽습니다."},
  "ownerMentions.title": {"en": "Owners", "ko": "담당자"},
  "ownerMentions.noMatch": {"en": "No owner matches \"{0}\".", "ko": "\"{0}\"와(과) 맞는 담당자가 없습니다."},
  "ownerMentions.none": {"en": "No other owner chats.", "ko": "다른 담당자 채팅이 없습니다."},
  "ownerMentions.attachments": {"en": "A message to another owner cannot carry attachments. Remove them first.", "ko": "다른 담당자에게 보내는 메시지에는 첨부를 넣을 수 없습니다. 첨부를 먼저 빼 주세요."},
  "ownerMentions.one": {"en": "Mention one owner per message.", "ko": "메시지 하나에는 담당자 한 명만 부를 수 있습니다."},
  "ownerMention.unknown": {"en": "There is no owner {0}. Nothing was sent.", "ko": "{0} 담당자가 없어 보내지 않았습니다."},
  "ownerMention.closed": {"en": "The chat of owner {0} is closed. Nothing was sent.", "ko": "{0} 담당자의 채팅이 닫혀 있어 보내지 않았습니다."},
  "ownerMention.self": {"en": "{0} is this chat's own number. Nothing was sent.", "ko": "{0}은(는) 이 채팅의 번호라서 보내지 않았습니다."},
  "ownerMention.unavailable": {"en": "The message could not be delivered to that owner.", "ko": "그 담당자에게 메시지를 전하지 못했습니다."},
  "work.owner.name": {"en": "Owner", "ko": "담당자"},
  "ownerRoom.you": {"en": "You", "ko": "사용자"},
  "ownerRoom.runtime": {"en": "Runtime", "ko": "런타임"},
  "ownerRoom.kind.claim": {"en": "Claim", "ko": "찜"},
  "ownerRoom.kind.release": {"en": "Released", "ko": "찜 해제"},
  "ownerRoom.kind.change": {"en": "Change notice", "ko": "변경 알림"},
  "ownerRoom.kind.conflict": {"en": "Claims overlap", "ko": "찜 겹침"},
  "ownerRoom.records": {"en": "{0} work records", "ko": "작업 기록 {0}건"},
  "ownerRoom.files": {"en": "{0} files", "ko": "파일 {0}개"},
  "sessionTabs.compact": {"en": "Compact {0} conversation", "ko": "{0} 대화 압축"},
  "work.owner.stop": {"en": "Stop {0}'s current work", "ko": "{0} 현재 작업 중지"},
  "work.query.cancel": {"en": "Cancel this waiting query: {0}", "ko": "대기 중인 질의 취소: {0}"},
  "work.query.cancel.unavailable": {"en": "The query already started or is no longer waiting, so it was not cancelled.", "ko": "이미 시작했거나 대기 중이 아닌 질의라 취소하지 못했습니다."},
  "chat.message.cancelled": {"en": "Cancelled before it ran", "ko": "취소됨"},
  "sessionTabs.compact.progress": {"en": "Compacting the {0} conversation…", "ko": "{0} 대화를 압축하고 있습니다…"},
  "sessionTabs.compact.working": {"en": "Compaction is available when the work ends", "ko": "작업이 끝나면 압축할 수 있습니다"},
  "sessionTabs.compact.unsupportedProvider": {"en": "{0} cannot compact a conversation in place", "ko": "{0}는 대화를 그 자리에서 압축하지 못합니다"},
  "sessionTabs.compact.failed": {"en": "Unable to compact the {0} conversation: {1}", "ko": "{0} 대화를 압축하지 못했습니다: {1}"},
  "sessionTabs.compact.busy": {"en": "This session's conversation is already being compacted or reset.", "ko": "이 세션의 대화를 이미 압축하거나 초기화하고 있습니다."},
  "sessionTabs.compact.running": {"en": "the owner is working; compact it when the work ends", "ko": "담당자가 작업 중입니다. 작업이 끝나면 압축할 수 있습니다"},
  "sessionTabs.compact.unsupported": {"en": "this provider cannot compact a conversation in place", "ko": "이 제공자는 대화를 그 자리에서 압축하지 못합니다"},
  "sessionTabs.compact.empty": {"en": "there is no conversation to compact yet", "ko": "아직 압축할 대화가 없습니다"},
  "sessionTabs.compact.unavailable": {"en": "This session's conversation cannot be compacted: only an open owner session can be.", "ko": "이 세션의 대화는 압축할 수 없습니다. 열려 있는 담당자 세션만 압축할 수 있습니다."},
  "sessionTabs.compact.invalid": {"en": "The Agent Factory runtime returned an invalid compaction response.", "ko": "Agent Factory 런타임이 올바르지 않은 압축 응답을 돌려주었습니다."},
  // Composer input: "/" commands, "@" files and provider image limits (design-main-chat 27).
  "composer.commands.group": {"en": "Commands", "ko": "명령"},
  "composer.skills.group": {"en": "Skills", "ko": "Skills"},
  "composer.commands.source.app": {"en": "Command", "ko": "명령"},
  "composer.commands.source.skill": {"en": "Skill", "ko": "Skill"},
  "composer.commands.source.command": {"en": "Custom command", "ko": "사용자 명령"},
  "composer.command.clear": {"en": "Start a new conversation with empty context", "ko": "빈 컨텍스트로 새 대화를 시작합니다"},
  "composer.command.compact": {"en": "Free up context by summarizing the conversation so far", "ko": "지금까지의 대화를 요약해 컨텍스트를 비웁니다"},
  "composer.command.rewind": {"en": "Rewind the conversation and/or code to a previous question", "ko": "대화나 코드를 이전 질문 시점으로 되돌립니다"},
  "composer.command.model": {"en": "Switch the model and its reasoning effort", "ko": "모델과 추론 수준을 바꿉니다"},
  "composer.command.effort": {"en": "Set the reasoning effort", "ko": "추론 수준을 정합니다"},
  "composer.command.fast": {"en": "Turn fast mode on or off", "ko": "빠른 모드를 켜거나 끕니다"},
  "composer.command.plan": {"en": "Plan before starting the work (plan mode); a description is sent as the request", "ko": "작업 전에 계획부터 세웁니다(계획 모드). 설명을 붙이면 그 글을 요청으로 보냅니다"},
  "composer.command.branch": {"en": "Continue in a new chat from the last answer", "ko": "마지막 답변 지점에서 새 채팅으로 분기합니다"},
  "composer.command.reason.compact": {"en": "This provider cannot compact a conversation", "ko": "이 공급자는 대화를 압축하지 못합니다"},
  "composer.command.reason.rewind": {"en": "There is no question to rewind to yet", "ko": "아직 되돌릴 질문이 없습니다"},
  "composer.command.reason.branch": {"en": "There is no finished answer to branch from yet", "ko": "아직 분기할 완료된 답변이 없습니다"},
  "composer.command.unavailable": {"en": "Cannot run {0}: {1}", "ko": "{0}을(를) 실행할 수 없습니다: {1}"},
  "composer.command.context": {"en": "Show how much of the context window this conversation uses", "ko": "이 대화가 컨텍스트를 얼마나 쓰는지 보여 줍니다"},
  // Skills, MCP servers and hooks (design-main-chat 30).
  "composer.command.mcp": {"en": "Show the MCP servers, their status and tools; switch or reconnect one", "ko": "MCP 서버와 상태·도구를 보고, 서버를 켜고 끄거나 다시 연결합니다"},
  "composer.command.hooks": {"en": "Show the hooks this provider runs", "ko": "이 공급자가 실행하는 hooks를 봅니다"},
  "composer.command.skills": {"en": "Show the Skills, where each comes from and which providers can use it", "ko": "Skills와 각 Skill의 출처, 쓸 수 있는 공급자를 봅니다"},
  // Output styles, side questions, recaps, usage limits and command arguments (design-main-chat 31).
  "composer.command.output-style": {"en": "Choose how answers are written (Default, Explanatory, Learning or your own style)", "ko": "답변을 쓰는 방식을 고릅니다(기본, 설명형, 학습형, 사용자 정의 스타일)"},
  "composer.command.btw": {"en": "Ask a quick side question without interrupting the work or adding to the conversation", "ko": "작업을 멈추지 않고 대화에 남기지 않는 짧은 곁질문을 합니다"},
  "composer.command.recap": {"en": "Show a one-line summary of this session", "ko": "이 세션을 한 줄로 요약해 보여 줍니다"},
  "composer.command.usage": {"en": "Show the plan usage limits and when they reset", "ko": "사용 한도와 재설정 시각을 보여 줍니다"},
  "outputStyle.title": {"en": "Output style", "ko": "출력 스타일"},
  "outputStyle.unsupported": {"en": "This Agent Factory plugin cannot apply output styles yet", "ko": "이 Agent Factory 플러그인은 아직 출력 스타일을 적용하지 못합니다"},
  "outputStyle.reason.prompt": {"en": "This provider has no output styles of its own, so the style's instructions follow each request", "ko": "이 공급자에는 출력 스타일 기능이 없어 스타일 지시를 요청마다 붙입니다"},
  "outputStyle.source.builtin": {"en": "Built-in", "ko": "내장"},
  "outputStyle.source.project": {"en": "Project", "ko": "프로젝트"},
  "outputStyle.source.user": {"en": "User", "ko": "사용자"},
  "outputStyle.selected": {"en": "Output style: {0} · applies from the next message", "ko": "출력 스타일: {0} · 다음 메시지부터 적용"},
  "outputStyle.unknown": {"en": "There is no output style named {0}", "ko": "{0}이라는 출력 스타일이 없습니다"},
  "outputStyle.description.default": {"en": "No style: the provider's usual software engineering answers", "ko": "스타일 없음: 공급자의 기본 소프트웨어 개발 답변"},
  "outputStyle.description.proactive": {"en": "Starts right away and makes reasonable assumptions instead of asking about routine decisions", "ko": "바로 작업을 시작하고 일상적인 결정은 묻지 않고 합리적으로 가정합니다"},
  "outputStyle.description.concise": {"en": "Leads with the result and leaves out preamble, narration and recaps", "ko": "결과부터 말하고 서론·진행 설명·되풀이를 뺍니다"},
  "outputStyle.description.explanatory": {"en": "Adds short Insight blocks that explain the choices behind the code", "ko": "코드 선택의 이유를 짧은 Insight 블록으로 설명합니다"},
  "outputStyle.description.learning": {"en": "Explains its choices and leaves small pieces of code for you to write", "ko": "선택을 설명하고 작은 코드 조각은 직접 쓰도록 남겨 둡니다"},
  "sideQuestion.label": {"en": "Side question", "ko": "곁질문"},
  "recap.label": {"en": "Recap", "ko": "요약"},
  "sideQuestion.dismiss": {"en": "Close", "ko": "닫기"},
  "sideQuestion.waiting": {"en": "Answering beside the work…", "ko": "작업 옆에서 답하는 중…"},
  "recap.waiting": {"en": "Summarizing the session…", "ko": "세션을 요약하는 중…"},
  "sideQuestion.unsupported": {"en": "This Agent Factory plugin cannot answer side questions yet", "ko": "이 Agent Factory 플러그인은 아직 곁질문에 답하지 못합니다"},
  "sideQuestion.empty": {"en": "There is no conversation yet", "ko": "아직 대화가 없습니다"},
  "sideQuestion.invalid": {"en": "The runtime returned no answer", "ko": "런타임이 답을 돌려주지 않았습니다"},
  "sideQuestion.none": {"en": "There is no side question yet", "ko": "아직 곁질문이 없습니다"},
  "usage.window.fiveHour": {"en": "5-hour limit", "ko": "5시간 한도"},
  "usage.window.weekly": {"en": "Weekly limit", "ko": "주간 한도"},
  "usage.window": {"en": "{0} {1} used, resets {2}", "ko": "{0} {1} 사용, {2} 재설정"},
  "usage.window.stale": {"en": "{0} has reset; no new reading yet", "ko": "{0} 재설정됨 · 새 기록 없음"},
  "usage.line": {"en": "Usage limits · {0}", "ko": "사용 한도 · {0}"},
  "usage.none": {"en": "Usage limits: the provider has not reported them yet", "ko": "사용 한도: 아직 공급자가 알려 주지 않았습니다"},
  "usage.near": {"en": "You've used {0} of your {1} · resets {2}", "ko": "{1}의 {0}를 썼습니다 · {2}에 재설정"},
  "usage.reached": {"en": "You've hit your {0} · resets {1}", "ko": "{0}에 도달했습니다 · {1}에 재설정"},
  "usage.reset": {"en": "Your {0} has reset · you can continue", "ko": "{0}가 재설정되었습니다 · 이어서 보낼 수 있습니다"},
  "usage.run.input": {"en": "input {0}", "ko": "입력 {0}"},
  "usage.run.output": {"en": "output {0}", "ko": "출력 {0}"},
  "usage.run.cacheRead": {"en": "cache read {0}", "ko": "캐시 읽기 {0}"},
  "usage.run.cacheWrite": {"en": "cache write {0}", "ko": "캐시 쓰기 {0}"},
  "usage.run.why": {"en": "About this usage", "ko": "사용량 설명"},
  "usage.run.cost.estimate": {"en": "The cost is the provider's list-price estimate; a subscription plan's actual bill differs.", "ko": "비용은 공급자가 알려 준 정가 기준 추정값입니다. 구독 요금제의 실제 청구와 다를 수 있습니다."},
  "usage.run.cost.unseparated": {"en": "The provider reports only the whole session's cost and the session's earlier cost was not recorded, so this answer's share is unknown.", "ko": "공급자는 세션 전체 비용만 알려 주는데 이 세션의 이전 비용 기록이 없어 이번 답의 비용을 나눌 수 없습니다."},
  "usage.run.cost.none": {"en": "{0} reports tokens but no cost, so only tokens are shown.", "ko": "{0}는 비용을 알려 주지 않아 토큰만 보입니다."},
  "usage.run.cost.noneAll": {"en": "No run here reported a cost (Codex and Antigravity report tokens only), so only tokens are shown.", "ko": "비용을 알려 준 실행이 없어 토큰만 보입니다(Codex·Antigravity는 토큰만 알려 줍니다)."},
  "usage.run.provider": {"en": "This provider", "ko": "이 공급자"},
  "usage.run.cost.partial": {"en": "{0} runs reported no cost and are left out of the cost.", "ko": "실행 {0}개는 비용을 알려 주지 않아 비용 합계에서 빠졌습니다."},
  "usage.run.unreported": {"en": "{0} runs reported no usage.", "ko": "실행 {0}개는 사용량을 알려 주지 않았습니다."},
  "usage.status.none": {"en": "No usage reported yet", "ko": "아직 보고된 사용량 없음"},
  "usage.status.cost": {"en": "Cost {0}", "ko": "비용 {0}"},
  "usage.status.tokens": {"en": "Tokens {0}", "ko": "토큰 {0}"},
  "usage.total.line": {"en": "This conversation · {0}", "ko": "이 대화 · {0}"},
  "usage.status.catalog": {"en": "Conversation usage", "ko": "대화 사용량"},
  "usage.status.catalog.description": {"en": "Tokens and cost of this conversation's answers and helpers, as the providers reported them", "ko": "이 대화의 답변과 보조자가 쓴 토큰과 비용(공급자가 알려 준 값)"},
  "command.model.unknown": {"en": "No model in this chat's list matches {0}", "ko": "이 채팅의 모델 목록에 {0}와 맞는 모델이 없습니다"},
  "command.model.selected": {"en": "Model: {0} · applies from the next message", "ko": "모델: {0} · 다음 메시지부터 적용"},
  "command.effort.default": {"en": "default", "ko": "기본"},
  "command.effort.current": {"en": "Reasoning effort: {0}", "ko": "추론 수준: {0}"},
  "command.effort.unknown": {"en": "Unknown reasoning effort {0}; use none, low, medium, high, xhigh, max or auto", "ko": "알 수 없는 추론 수준 {0}입니다. none, low, medium, high, xhigh, max, auto 중 하나를 쓰세요"},
  "command.effort.selected": {"en": "Reasoning effort: {0} · applies from the next message", "ko": "추론 수준: {0} · 다음 메시지부터 적용"},
  "command.fast.unknown": {"en": "Use /fast on or /fast off", "ko": "/fast on 또는 /fast off로 쓰세요"},
  "command.fast.on": {"en": "Fast mode on · applies from the next message", "ko": "빠른 모드 켬 · 다음 메시지부터 적용"},
  "command.fast.off": {"en": "Fast mode off · applies from the next message", "ko": "빠른 모드 끔 · 다음 메시지부터 적용"},
  "extensions.unsupported": {"en": "This Agent Factory plugin cannot list Skills, MCP servers and hooks yet", "ko": "이 Agent Factory 플러그인은 아직 Skills·MCP 서버·hooks를 보여 주지 못합니다"},
  "extensions.title.mcp": {"en": "MCP servers", "ko": "MCP 서버"},
  "extensions.title.hooks": {"en": "Hooks", "ko": "Hooks"},
  "extensions.title.skills": {"en": "Skills", "ko": "Skills"},
  "extensions.tools.title": {"en": "Tools of {0}", "ko": "{0}의 도구"},
  "extensions.tools.count": {"en": "{0} tools", "ko": "도구 {0}개"},
  "extensions.empty.mcp": {"en": "No MCP servers are configured for this provider", "ko": "이 공급자에 설정된 MCP 서버가 없습니다"},
  "extensions.empty.hooks": {"en": "No hooks are registered", "ko": "등록된 hooks가 없습니다"},
  "extensions.empty.skills": {"en": "No Skills were found", "ko": "찾은 Skill이 없습니다"},
  "extensions.empty.tools": {"en": "This server reported no tools", "ko": "이 서버가 알려 준 도구가 없습니다"},
  "extensions.loading": {"en": "Reading the provider's settings", "ko": "공급자 설정을 읽는 중"},
  "extensions.configFiles": {"en": "Read from:\n{0}", "ko": "읽은 파일:\n{0}"},
  "extensions.checkAgain": {"en": "Check again", "ko": "다시 확인"},
  "extensions.reconnect": {"en": "Reconnect", "ko": "다시 연결"},
  "extensions.back": {"en": "Back to the servers", "ko": "서버 목록으로"},
  "extensions.enable": {"en": "Turn on {0}", "ko": "{0} 켜기"},
  "extensions.disable": {"en": "Turn off {0}", "ko": "{0} 끄기"},
  "extensions.login": {"en": "Sign in with: {0}", "ko": "로그인 명령: {0}"},
  "extensions.status.connected": {"en": "Connected", "ko": "연결됨"},
  "extensions.status.managed": {"en": "Attached by Agent Factory", "ko": "Agent Factory가 연결"},
  "extensions.status.failed": {"en": "Failed to connect", "ko": "연결 실패"},
  "extensions.status.needs-auth": {"en": "Needs sign-in", "ko": "로그인 필요"},
  "extensions.status.unknown": {"en": "Not checked", "ko": "확인하지 않음"},
  "extensions.status.not-checked": {"en": "Not checked yet", "ko": "아직 확인하지 않음"},
  "extensions.status.disabled": {"en": "Off", "ko": "꺼짐"},
  "extensions.status.pending": {"en": "Waiting for approval", "ko": "승인 대기"},
  "extensions.pending": {"en": "This project server is not approved yet; turn it on to approve it", "ko": "아직 승인하지 않은 프로젝트 서버입니다. 켜면 승인합니다"},
  "extensions.status.checking": {"en": "Checking the connection", "ko": "연결을 확인하는 중"},
  "extensions.scope.project": {"en": "Project", "ko": "프로젝트"},
  "extensions.scope.user": {"en": "User", "ko": "사용자"},
  "extensions.scope.local": {"en": "Local", "ko": "로컬"},
  "extensions.scope.plugin": {"en": "Plugin", "ko": "플러그인"},
  "extensions.scope.built-in": {"en": "Built-in", "ko": "기본 제공"},
  "extensions.scope.agent-factory": {"en": "Agent Factory", "ko": "Agent Factory"},
  "extensions.source.project": {"en": "Project", "ko": "프로젝트"},
  "extensions.source.user": {"en": "User", "ko": "사용자"},
  "extensions.source.local": {"en": "Local", "ko": "로컬"},
  "extensions.source.plugin": {"en": "Plugin", "ko": "플러그인"},
  "extensions.source.system": {"en": "System", "ko": "시스템"},
  "extensions.source.managed": {"en": "Managed", "ko": "관리 설정"},
  "extensions.source.agent-factory": {"en": "Agent Factory runtime", "ko": "Agent Factory 런타임"},
  "extensions.trust.untrusted": {"en": "Not trusted", "ko": "신뢰 안 됨"},
  "extensions.trust.modified": {"en": "Changed since trusted", "ko": "신뢰 뒤 바뀜"},
  "extensions.hooks.allTools": {"en": "Every tool", "ko": "모든 도구"},
  "extensions.hooks.role": {"en": "Some roles", "ko": "일부 역할"},
  "extensions.skills.model": {"en": "Model may use it", "ko": "모델이 스스로 사용"},
  "extensions.skills.manual": {"en": "Only by /name", "ko": "/이름으로만 사용"},
  "extensions.reason.protected": {"en": "Agent Factory needs this server: it is attached to every run and cannot be switched off", "ko": "Agent Factory에 필요한 서버입니다. 모든 실행에 연결되며 끌 수 없습니다"},
  "extensions.reason.plugin": {"en": "This server belongs to a plugin; switch the plugin: {0}", "ko": "플러그인의 서버입니다. 플러그인을 끄세요: {0}"},
  "extensions.reason.builtin.codex": {"en": "Codex provides this server itself (ChatGPT apps); switch it in Codex settings", "ko": "Codex가 직접 제공하는 서버(ChatGPT 앱)입니다. Codex 설정에서 바꾸세요"},
  "extensions.reason.skill.folder": {"en": "This provider does not read the folder this Skill is in", "ko": "이 공급자는 이 Skill이 있는 폴더를 읽지 않습니다"},
  "extensions.reason.skill.model": {"en": "This Skill sets user-invocable: false; only the model can use it", "ko": "이 Skill은 user-invocable: false라 모델만 쓸 수 있습니다"},
  "extensions.reason.hook.internal": {"en": "Agent Factory runs this hook for its own work (team messages, role rules); it cannot be switched off here", "ko": "Agent Factory가 자체 작업(팀 메시지, 역할 규칙)에 쓰는 hook입니다. 여기서 끌 수 없습니다"},
  "extensions.reason.hook.runs.antigravity": {"en": "agy reports no hook runs; only a PreToolUse hook that blocks a tool is shown, from the tool's error", "ko": "agy는 hook 실행을 알리지 않습니다. 도구를 막은 PreToolUse hook만 도구 오류로 보입니다"},
  "extensions.reason.approval.antigravity": {"en": "agy --print has no channel for approval requests, so MCP tools run without approval cards", "ko": "agy --print에는 승인 요청 통로가 없어 MCP 도구가 승인 카드 없이 실행됩니다"},
  "extensions.reason.login.antigravity": {"en": "agy has no MCP sign-in command; add the server's credentials as headers or environment variables", "ko": "agy에는 MCP 로그인 명령이 없습니다. 서버 인증 정보를 헤더나 환경 변수로 넣으세요"},
  "extensions.reason.reconnect.claude": {"en": "Claude reconnects every server when a run starts; this checks the connection now", "ko": "Claude는 실행을 시작할 때 모든 서버에 다시 연결합니다. 다시 연결은 지금 연결을 확인합니다"},
  "extensions.reason.reconnect.codex": {"en": "Codex starts the servers again for the next run; this checks the connection now", "ko": "Codex는 다음 실행에서 서버를 다시 시작합니다. 다시 연결은 지금 연결을 확인합니다"},
  "extensions.reason.reconnect.antigravity": {"en": "agy connects the servers when a run starts; this checks the connection now", "ko": "agy는 실행을 시작할 때 서버에 연결합니다. 다시 연결은 지금 연결을 확인합니다"},
  "ui.hook.run.success": {"en": "Ran", "ko": "실행함"},
  "ui.hook.run.blocked": {"en": "Blocked the step", "ko": "단계를 막음"},
  "ui.hook.run.failed": {"en": "Failed", "ko": "실패"},
  "ui.hook.run.stopped": {"en": "Stopped the turn", "ko": "턴을 멈춤"},
  "composer.command.compact.instructions.unsupported": {"en": "This provider cannot take summary instructions: {0}. Send /compact alone.", "ko": "이 공급자는 요약 지시를 받지 못합니다: {0}. /compact만 보내세요."},
  "compaction.done": {"en": "Conversation compacted", "ko": "대화를 압축했습니다"},
  "compaction.done.tokens": {"en": "Conversation compacted · {0} → {1} tokens", "ko": "대화를 압축했습니다 · {0} → {1} 토큰"},
  "compaction.done.before": {"en": "Conversation compacted · {0} tokens before; the new size shows after the next answer", "ko": "대화를 압축했습니다 · 압축 전 {0} 토큰, 압축 뒤 크기는 다음 답변 뒤에 보입니다"},
  "compaction.instructions": {"en": "Summary instructions: {0}", "ko": "요약 지시: {0}"},
  "compaction.summary.none": {"en": "This provider shows no summary of the compaction", "ko": "이 공급자는 압축 요약을 보여 주지 않습니다"},
  "compaction.reason.instructions.codex": {"en": "Codex compaction (thread/compact/start) takes no summary instructions", "ko": "Codex 압축(thread/compact/start)은 요약 지시를 받지 않습니다"},
  "compaction.reason.summary.codex": {"en": "Codex keeps the compaction summary encrypted", "ko": "Codex는 압축 요약을 암호화해 보관해 내용을 보여 줄 수 없습니다"},
  "compaction.reason.window.antigravity": {"en": "Antigravity reports no context window", "ko": "Antigravity는 컨텍스트 한도를 알려 주지 않습니다"},
  "compaction.reason.auto.antigravity": {"en": "Antigravity reports no context window, so the point near the limit is unknown", "ko": "Antigravity는 컨텍스트 한도를 알려 주지 않아 한도 근처를 알 수 없습니다"},
  "context.none": {"en": "Context: no usage observed yet (it shows after the first answer)", "ko": "컨텍스트: 아직 관측된 사용량이 없습니다(첫 답변 뒤에 보입니다)"},
  "context.used": {"en": "Context: {0} / {1} tokens used ({2}) · {3} left · Auto-compact: {4}", "ko": "컨텍스트: {0} / {1} 토큰 사용({2}) · 남은 양 {3} · 자동 압축: {4}"},
  "context.used.only": {"en": "Context: {0} tokens used · Window: unknown ({1}) · Auto-compact: {2}", "ko": "컨텍스트: {0} 토큰 사용 · 한도: 알 수 없음({1}) · 자동 압축: {2}"},
  "context.window.unknown": {"en": "the provider reports no context window", "ko": "공급자가 컨텍스트 한도를 알려 주지 않습니다"},
  "context.auto.on": {"en": "the provider compacts near the limit", "ko": "공급자가 한도 근처에서 실행"},
  "context.auto.off": {"en": "unavailable ({0})", "ko": "사용할 수 없음({0})"},
  "context.near.limit": {"en": "This conversation has used {0} of its context ({1} left). Run /compact to compact it and keep working.", "ko": "컨텍스트를 {0} 썼습니다(남은 양 {1}). /compact로 압축하면 이어서 작업할 수 있습니다."},
  "composer.command.compact.started": {"en": "Compacting the conversation…", "ko": "대화를 압축하고 있습니다…"},
  "composer.command.compact.this": {"en": "this", "ko": "이"},
  "composer.command.rewind.title": {"en": "Rewind to a question", "ko": "되돌릴 질문 선택"},
  "composer.command.rewind.untitled": {"en": "(question without text)", "ko": "(글 없는 질문)"},
  "composer.image.rejected": {"en": "Image {0} was not added: {1}", "ko": "{0} 이미지를 넣지 않았습니다: {1}"},
  "composer.image.refused": {"en": "The images cannot be sent: {0}", "ko": "이미지를 보낼 수 없습니다: {0}"},
  "composer.image.type": {"en": "this provider does not accept {0} images (accepted: {1})", "ko": "이 공급자는 {0} 이미지를 받지 않습니다(받는 형식: {1})"},
  "composer.image.size": {"en": "each image can be up to {0}", "ko": "이미지 한 장은 {0}까지 보낼 수 있습니다"},
  "composer.image.count": {"en": "a message can carry up to {0} images", "ko": "한 메시지에 이미지는 {0}장까지 보낼 수 있습니다"},
  "composer.image.total": {"en": "a message's images can total up to {0}", "ko": "한 메시지의 이미지는 모두 합쳐 {0}까지 보낼 수 있습니다"},
  "composer.image.dimension": {"en": "an image can be up to {0} px on each side", "ko": "이미지 가로·세로는 {0}px까지입니다"},
  "work.closedSessions.reopen": {"en": "Reopen", "ko": "다시 열기"},
  "work.closedSessions.reopenLabel": {"en": "Reopen {0}", "ko": "{0} 다시 열기"},
  "messageFlow.agent": {"en": "Session ID", "ko": "세션 ID"},
  "messageFlow.run": {"en": "Run ID", "ko": "실행 ID"},
  "messageFlow.routerModel": {"en": "Router model", "ko": "분배 모델"},
  "messageFlow.sessionModel": {"en": "Session model", "ko": "세션 모델"},
  "messageFlow.reason": {"en": "Routing reason", "ko": "분배 이유"},
  "messageFlow.observed": {"en": "Routing observed at", "ko": "분배 관찰 시각"},
  "messageFlow.unrecorded": {"en": "Not recorded", "ko": "기록 없음"},
  "messageFlow.source": {"en": "View source result", "ko": "원본 결과 보기"},
  "messageFlow.reason.no-candidates": {"en": "No existing topic to compare", "ko": "비교할 기존 주제 없음"},
  "messageFlow.reason.first-message": {"en": "First message starts the primary session", "ko": "첫 메시지는 기본 세션으로 전달"},
  "messageFlow.reason.fixed-target": {"en": "This input follows its fixed execution path", "ko": "이 입력은 지정된 실행 경로로 전달"},
  "messageFlow.reason.router-stalled": {"en": "The owner stopped responding; the main session handles it", "ko": "담당자 응답이 끊겨 기본 세션에서 처리"},
  "messageFlow.reason.router-unavailable": {"en": "No owner model can run here; the main session handles it", "ko": "담당자 모델을 실행할 수 없어 기본 세션에서 처리"},
  "messageFlow.reason.unavailable": {"en": "Model inference is not connected", "ko": "모델 추론이 연결되지 않음"},
  "messageFlow.reason.single-source": {"en": "One result is shown directly", "ko": "단일 결과는 바로 표시"},
  "logs.time.file-modified": {"en":"File modified", "ko":"파일 수정 시각"},
  "logs.time.run-start": {"en":"Run time", "ko":"실행 시각"},
  "meter.unknown": {"en": "Unknown", "ko": "미확인"},
  "logs.tab": {"en": "Logs", "ko": "로그"},
  "experience.sync-status": {"en": "Synchronization", "ko": "동기화 상태"},
  "sync.run": {"en": "Sync", "ko": "동기화"},
  "sync.running": {"en": "Syncing…", "ko": "동기화 중…"},
  "sync.checking": {"en": "Checking sync", "ko": "동기화 확인 중"},
  "sync.details": {"en": "View synchronization details", "ko": "동기화 상세 보기"},
  "sync.stale": {"en": "The sync plan changed. Refresh the status and try again.", "ko": "동기화 계획이 변경되었습니다. 상태를 새로 확인한 뒤 다시 실행해 주세요."},
  "sync.noTargets": {"en": "No managed sync targets", "ko": "동기화 대상 없음"},
  "sync.failed": {"en": "Synchronization failed", "ko": "동기화 실패"},
  "sync.header.current": {"en": "Up to date", "ko": "최신"},
  "sync.header.outdated": {"en": "Update needed", "ko": "업데이트 필요"},
  "sync.header.conflict": {"en": "Conflict", "ko": "충돌"},
  "sync.header.syncing": {"en": "Syncing…", "ko": "동기화 중…"},
  "sync.header.checking": {"en": "Checking…", "ko": "확인 중…"},
  "sync.header.failed": {"en": "Sync failed", "ko": "동기화 실패"},
  "sync.header.sourceMissing": {"en": "Canonical source missing", "ko": "정본 없음"},
  "sync.header.noTargets": {"en": "No sync targets", "ko": "동기화 대상 없음"},
  "sync.source": {"en": "Canonical revision", "ko": "정본 버전"},
  "sync.disk": {"en": "Host disk revision", "ko": "호스트 디스크 버전"},
  "sync.last": {"en": "Last synced revision", "ko": "마지막 동기화 버전"},
  "sync.plan": {"en": "Plan ID", "ko": "계획 ID"},
  "sync.session": {"en": "Session consumed revision", "ko": "세션이 읽은 버전"},
  "sync.unknown": {"en": "None", "ko": "없음"},
  "sync.base": {"en": "Base", "ko": "기준본"},
  "sync.destination": {"en": "Host copy", "ko": "호스트 사본"},
  "sync.backups": {"en": "Recovery backups", "ko": "복구 백업"},
  "sync.noHosts": {"en": "No host copies found", "ko": "호스트 사본이 없습니다"},
  "sync.partialHosts": {"en": "Completed hosts", "ko": "적용 완료 호스트"},
  "sync.state.current": {"en": "Current", "ko": "최신"},
  "sync.state.outdated": {"en": "Update available", "ko": "업데이트 필요"},
  "sync.state.conflict": {"en": "Review needed", "ko": "변경 검토 필요"},
  "sync.state.partial": {"en": "Partial application", "ko": "일부 적용"},
  "sync.state.recovery-required": {"en": "Recovery required", "ko": "복구 필요"},
  "sync.state.error": {"en": "Cannot inspect", "ko": "조회 실패"},
  "sync.state.source-missing": {"en": "Canonical source missing", "ko": "정본 없음"},
  "sync.kind.converged": {"en": "Content matches; metadata differs", "ko": "내용 일치 · 관리 정보 차이"},
  "sync.kind.source-update": {"en": "Canonical change", "ko": "정본 변경"},
  "sync.kind.destination-only": {"en": "Independent host change", "ko": "사본 독립 변경"},
  "sync.kind.already-incorporated": {"en": "Already in canonical source", "ko": "정본에 이미 반영됨"},
  "sync.kind.mergeable": {"en": "Text merge candidate", "ko": "텍스트 병합 후보"},
  "sync.kind.conflict": {"en": "Conflict", "ko": "충돌"},
  "sync.kind.unowned": {"en": "Ownership unknown", "ko": "관리 소유권 없음"},
  "sync.kind.baseline-unavailable": {"en": "Baseline unavailable", "ko": "기준본 없음"},
  "sync.kind.merge-unavailable": {"en": "Merge analysis unavailable", "ko": "병합 분석 불가"},
  "sync.back": {"en": "← Memory", "ko": "← 메모리로"},
  "sync.summary.skills": {"en": "Skills", "ko": "스킬"},
  "sync.summary.allCurrent": {"en": "All {0} tools up to date", "ko": "{0}개 도구 모두 최신"},
  "sync.summary.lastSynced": {"en": "Last synced {0}", "ko": "마지막 동기화 {0}"},
  "sync.tools": {"en": "Tools", "ko": "도구"},
  "sync.more": {"en": "Details", "ko": "자세히"},
  "sync.sentence.current": {"en": "This copy matches the canonical skills.", "ko": "정본 스킬과 같습니다."},
  "sync.sentence.outdated": {"en": "The canonical skills changed. Sync to update this copy.", "ko": "정본 스킬이 바뀌었습니다. 동기화하면 이 사본이 최신이 됩니다."},
  "sync.sentence.conflict": {"en": "This copy has changes that differ from the canonical skills.", "ko": "이 사본에 정본과 다른 변경이 있습니다."},
  "sync.sentence.partial": {"en": "The last sync reached only some tools.", "ko": "지난 동기화가 일부 도구에만 적용되었습니다."},
  "sync.sentence.recovery-required": {"en": "The last sync stopped midway and this copy needs recovery.", "ko": "지난 동기화가 중간에 멈춰 이 사본을 복구해야 합니다."},
  "sync.sentence.error": {"en": "This copy could not be inspected.", "ko": "이 사본을 조회하지 못했습니다."},
  "sync.sentence.source-missing": {"en": "The canonical skills in docs/skills are missing.", "ko": "docs/skills의 정본 스킬을 찾을 수 없습니다."},
  "sync.reconcile": {"en": "Back up and match canonical", "ko": "백업하고 정본으로 맞추기"},
  "sync.reconcile.about": {"en": "Backs up changes in the copies, then rebuilds them from docs/skills. The canonical source does not change.", "ko": "사본 쪽 변경을 백업한 뒤 docs/skills 기준으로 다시 만듭니다. 정본은 바뀌지 않습니다."},
  "sync.reconcile.confirm": {"en": "Confirm back up and match", "ko": "백업하고 맞추기 확인"},
  "sync.reconcile.cancel": {"en": "Cancel", "ko": "취소"},
  "sync.reconcile.running": {"en": "Backing up and matching…", "ko": "백업하고 맞추는 중…"},
  "sync.reconcile.done": {"en": "Matched to the canonical source", "ko": "정본으로 맞췄습니다"},
  "sync.reconcile.failed": {"en": "Could not match", "ko": "맞추지 못했습니다"},
  "sync.reconcile.hosts": {"en": "Hosts", "ko": "대상 호스트"},
  "sync.reconcile.matched": {"en": "Matched hosts", "ko": "맞춘 호스트"},
  "sync.reconcile.backups": {"en": "Backup location", "ko": "백업 위치"},
  "sync.reconcile.state": {"en": "New state", "ko": "새 상태"},
  "sync.reconcile.none": {"en": "None", "ko": "없음"},
  "experience.browse": {"en": "Browse sources", "ko": "자료 종류"},
  "experience.documents": {"en": "Documents", "ko": "문서"},
  "experience.runs": {"en": "Past executions", "ko": "과거 실행"},
  "experience.lessons": {"en": "Lesson history", "ko": "교훈 이력"},
  "experience.search": {"en": "Search evidence", "ko": "근거 검색"},
  "experience.count": {"en": "{0} matches", "ko": "검색 결과 {0}건"},
  "experience.lessonSummary": {"en": "{0} occurrences · {1} publications · {2} applications", "ko": "발생 {0}건 · 게시 {1}건 · 적용 {2}건"},
  "experience.evaluationSummary": {"en": "Evaluations: {0} passed · {1} failed", "ko": "평가: 통과 {0}건 · 실패 {1}건"},
  "experience.evaluation.original": {"en": "Original case", "ko": "원사례"},
  "experience.evaluation.held-out": {"en": "Held-out case", "ko": "별도 사례"},
  "experience.evaluation.pass": {"en": "Passed", "ko": "통과"},
  "experience.evaluation.fail": {"en": "Failed", "ko": "실패"},
  "experience.evaluation.unknown": {"en": "No result", "ko": "결과 없음"},
  "experience.previous": {"en": "Previous", "ko": "이전"},
  "experience.next": {"en": "Next", "ko": "다음"},
  "experience.use": {"en": "Use in message", "ko": "작업에 사용"},
  "experience.staged": {"en": "Added to composer", "ko": "작성기에 추가됨"},
  "experience.selected": {"en": "Selected evidence", "ko": "선택한 근거"},
  "experience.remove": {"en": "Remove", "ko": "제거"},
  "experience.state": {"en": "State", "ko": "상태"},
  "experience.scope": {"en": "Scope", "ko": "적용 범위"},
  "experience.occurrences": {"en": "Occurrences and sources", "ko": "발생과 근거"},
  "experience.candidates": {"en": "Candidates and evaluations", "ko": "후보와 평가"},
  "experience.publications": {"en": "Published versions", "ko": "게시 버전"},
  "experience.applications": {"en": "Application outcomes", "ko": "적용 결과"},
  "experience.retirements": {"en": "Retirements", "ko": "폐기 이력"},
  "experience.none": {"en": "No records", "ko": "기록 없음"},
  "experience.original": {"en": "Original source", "ko": "원문"},
  "experience.characters": {"en": "Characters {0}–{1} / {2}", "ko": "문자 {0}–{1} / {2}"},
  "experience.usedSources": {"en": "Evidence delivered to this execution", "ko": "이 실행에 전달된 근거"},
  "experience.reread": {"en": "Read current version", "ko": "현재 버전 다시 읽기"},
  "experience.unreadable": {"en": "{0} unreadable sources", "ko": "읽지 못한 자료 {0}건"},
  "experience.unavailable": {"en": "The connected plugin does not support versioned evidence. Update the matching extension and plugin.", "ko": "연결된 플러그인이 근거 버전 연결을 지원하지 않습니다. 익스텐션과 플러그인을 함께 갱신해 주세요."},
  "experience.status.active": {"en": "Active", "ko": "활성"},
  "experience.status.candidate": {"en": "Candidate", "ko": "후보"},
  "experience.status.unresolved": {"en": "Unresolved", "ko": "미해결"},
  "experience.status.resolved": {"en": "Resolved", "ko": "해결됨"},
  "experience.status.retired": {"en": "Retired", "ko": "폐기됨"},
  "experience.status.success": {"en": "Success", "ko": "성공"},
  "experience.status.recurrence": {"en": "Recurrence", "ko": "재발"},
  "experience.status.correction": {"en": "Correction", "ko": "정정"},
  "experience.status.unused": {"en": "Not used", "ko": "미적용"},
  "experience.status.completed": {"en": "Completed", "ko": "완료"},
  "experience.status.failed": {"en": "Failed", "ko": "실패"},
  "experience.status.running": {"en": "Running", "ko": "실행 중"},
  "docs.tab": {"en": "Memory", "ko": "메모리"},
  "docs.search": {"en": "Search documents", "ko": "문서 검색"},
  "docs.scope.global": {"en": "Global", "ko": "글로벌"},
  "docs.scope.global.about": {"en": "Skills installed for every project: the Agent Factory plugin, Codex (OpenAI), Claude and Antigravity", "ko": "모든 프로젝트에 설치된 스킬: Agent Factory 플러그인, Codex(OpenAI), Claude, Antigravity"},
  "docs.scope.project": {"en": "Project", "ko": "프로젝트"},
  "docs.scope.project.about": {"en": "Every Markdown document under this project's docs folder", "ko": "이 프로젝트 docs 폴더의 모든 Markdown 문서"},
  "docs.source.plugin": {"en": "Agent Factory plugin", "ko": "Agent Factory 플러그인"},
  "docs.source.codex": {"en": "Codex (OpenAI)", "ko": "Codex (OpenAI)"},
  "docs.source.claude": {"en": "Claude", "ko": "Claude"},
  "docs.source.antigravity": {"en": "Antigravity", "ko": "Antigravity"},
  "docs.source.agents": {"en": "Shared agent skills", "ko": "공용 에이전트 스킬"},
  "docs.group.artifact": {"en": "artifact", "ko": "산출물"},
  "docs.group.lessons-learned": {"en": "lessons-learned", "ko": "교훈"},
  "docs.group.skills": {"en": "skills", "ko": "스킬"},
  "docs.group.original": {"en": "original", "ko": "원본"},
  "docs.group.refined": {"en": "refined", "ko": "정제본"},
  "docs.loading": {"en": "Loading documents…", "ko": "문서를 불러오는 중입니다…"},
  "docs.empty": {"en": "No documents.", "ko": "문서가 없습니다."},
  "docs.noMatch": {"en": "No documents match the search.", "ko": "검색과 맞는 문서가 없습니다."},
  "docs.select": {"en": "Select a document on the left.", "ko": "왼쪽에서 문서를 고르십시오."},
  "docs.reading": {"en": "Reading the document…", "ko": "문서를 읽는 중입니다…"},
  "docs.readError": {"en": "Could not read the document: {0}", "ko": "문서를 읽지 못했습니다: {0}"},
  "docs.listError": {"en": "Could not list documents: {0}", "ko": "문서 목록을 읽지 못했습니다: {0}"},
  "docs.openSource": {"en": "Open original", "ko": "원문 열기"},
  "docs.back": {"en": "Back", "ko": "뒤로"},
  "docs.close": {"en": "Close", "ko": "닫기"},
  "docs.recent.global": {"en": "Recently changed skills", "ko": "최근 수정된 스킬"},
  "docs.recent.project": {"en": "Recently changed documents", "ko": "최근 수정한 문서"},
  "docs.metadata": {"en": "Metadata", "ko": "메타데이터"},
  "docs.resize": {"en": "Resize the document list", "ko": "문서 목록 너비 조절"},
  "docs.diagram.loading": {"en": "Preparing the diagram…", "ko": "도표를 준비하고 있습니다…"},
  "docs.diagram.error": {"en": "Could not render the diagram: {0}", "ko": "도표를 그리지 못했습니다: {0}"},
  "docs.diagram.open": {"en": "Open in the interactive Archify viewer", "ko": "대화형 Archify 뷰어로 열기"},
  "docs.package": {"en": "Package documents", "ko": "패키지 문서"},
  "docs.package.entry": {"en": "Overview", "ko": "개요"},
  "docs.asset.loading": {"en": "Loading the linked file…", "ko": "연결된 파일을 불러오고 있습니다…"},
  "docs.asset.error": {"en": "Could not show the linked file: {0}", "ko": "연결된 파일을 표시하지 못했습니다: {0}"},
  "docs.untrusted": {"en": "Open diagrams in a trusted workspace.", "ko": "신뢰할 수 있는 작업 영역에서 도표를 열어 주십시오."},
  "docs.outside": {"en": "This link points outside the document source.", "ko": "이 링크는 문서 위치 밖을 가리킵니다."},
  "link.outside": {"en": "This file is outside the workspace and explicitly attached paths.", "ko": "작업 공간과 명시적으로 첨부한 경로 밖의 파일입니다."},
  "link.notFile": {"en": "The file link does not point to a regular file.", "ko": "일반 파일을 가리키는 링크가 아닙니다."},
  "link.codePath": {"en": "{0}+click to open", "ko": "{0}+클릭으로 열기"},
  "docs.external": {"en": "External link (not opened here)", "ko": "외부 링크 (여기서 열지 않음)"},
  "logs.open": {"en": "View logs", "ko": "로그 보기"},
  "logs.agent": {"en": "Helper / owner", "ko": "보조자·담당자"},
  "logs.task": {"en": "Task", "ko": "작업"},
  "logs.run": {"en": "Run", "ko": "실행"},
  "logs.search": {"en": "Search", "ko": "검색"},
  "logs.event": {"en": "Event type", "ko": "이벤트 종류"},
  "logs.from": {"en": "From", "ko": "시작 시각"},
  "logs.to": {"en": "To", "ko": "종료 시각"},
  "logs.errorsOnly": {"en": "Errors only", "ko": "오류만"},
  "logs.live": {"en": "Auto refresh", "ko": "자동 갱신"},
  "logs.refresh": {"en": "Refresh logs", "ko": "로그 새로고침"},
  "logs.previous": {"en": "Previous", "ko": "이전"},
  "logs.next": {"en": "Next", "ko": "다음"},
  "logs.all": {"en": "All", "ko": "전체"},
  "logs.invalidTime": {"en": "Check the time range.", "ko": "시간 범위를 확인해 주세요."},
  "logs.sources": {"en": "Source availability ({0})", "ko": "기록 파일 상태 ({0})"},
  "logs.missing": {"en": "Not recorded", "ko": "미기록"},
  "logs.error": {"en": "Read failed", "ko": "조회 실패"},
  "logs.pending": {"en": "Record being written", "ko": "기록 작성 중"},
  "logs.count": {"en": "{0}–{1} of {2} records", "ko": "전체 {2}건 중 {0}–{1}건"},
  "logs.empty": {"en": "No matching records. See source availability.", "ko": "조건에 맞는 기록이 없습니다. 기록 파일 상태를 확인해 주세요."},
  "logs.noTime": {"en": "Time not recorded", "ko": "시각 미기록"},
  "logs.raw": {"en": "Include raw records", "ko": "원본 기록 포함"},
  "logs.copy": {"en": "Copy for AI (JSONL)", "ko": "AI용 JSONL 복사"},
  "logs.tokens": {"en": "in {0} · out {1}", "ko": "입력 {0} · 출력 {1}"},
  "logs.context": {"en": "context {0} / {1}", "ko": "컨텍스트 {0} / {1}"},
  "logs.gap": {"en": "Time since the previous step", "ko": "앞 단계 이후 경과"},
  "logs.finished": {"en": "Run finished · {0}", "ko": "실행 종료 · {0}"},
  "logs.outcome.completed": {"en": "completed", "ko": "완료"},
  "logs.outcome.failed": {"en": "failed", "ko": "실패"},
  "logs.outcome.cancelled": {"en": "cancelled", "ko": "취소"},
  "logs.request": {"en": "Request ID", "ko": "요청 ID"},
  "logs.request.placeholder": {"en": "Message ref / Run ID", "ko": "메시지 참조 / 실행 ID"},
  "logs.request.hint": {"en": "Message reference or run ID (empty: all)", "ko": "메시지 참조 또는 실행 ID (비우면 전체)"},
  "logs.range": {"en": "{0}–{1} (newest runs first)", "ko": "{0}–{1}건 (최근 실행부터)"},
  "logs.kind.request": {"en": "Request", "ko": "요청"},
  "logs.kind.lifecycle": {"en": "Progress", "ko": "진행"},
  "logs.kind.message": {"en": "Response", "ko": "응답"},
  "logs.kind.reasoning": {"en": "Reasoning", "ko": "추론"},
  "logs.kind.tool": {"en": "Tool", "ko": "도구"},
  "logs.kind.file": {"en": "File change", "ko": "파일 변경"},
  "logs.kind.usage": {"en": "Usage", "ko": "사용량"},
  "logs.kind.result": {"en": "Result", "ko": "결과"},
  "logs.kind.error": {"en": "Error", "ko": "오류"},
  "logs.kind.record": {"en": "Record", "ko": "기록"},
  "logs.kind.wire": {"en": "Wire", "ko": "통신"},
  "card.title": {"en":"Full task title", "ko":"전체 작업명"},
  "card.goal": {"en":"Goal", "ko":"수행 목표"},
  "card.performer": {"en":"Helper", "ko":"보조자"},
  "card.domain": {"en":"Domain label", "ko":"도메인 라벨"},
  "card.stage": {"en":"Stage", "ko":"현재 단계"},
  "card.activity": {"en":"Latest activity", "ko":"최근 활동"},
  "card.started": {"en":"Started", "ko":"시작 시각"},
  "card.elapsed": {"en":"Run duration", "ko":"실행 시간"},
  "card.updated": {"en":"Run updated", "ko":"실행 갱신"},
  "card.result": {"en":"Work result", "ko":"수행 결과"},
  "card.request": {"en":"Delivered request", "ko":"전달 명령서"},
  "card.reason": {"en":"Outcome / stop reason", "ko":"종료·중단 사유"},
  "card.failure": {"en":"Failure reason", "ko":"실패 이유"},
  "card.childIncomplete": {"en":"The helper did not complete the task.", "ko":"보조자가 작업을 완료하지 못했습니다."},
  "card.failureUnknown": {"en":"The task failed. No detailed reason was recorded.", "ko":"작업이 실패했습니다. 구체적인 이유는 기록되지 않았습니다."},
  "card.inspectFailure": {"en":"Inspect failure logs", "ko":"오류 로그 확인"},
  "card.noFiles": {"en":"No changed files reported", "ko":"변경 파일 없음으로 보고됨"},
  "card.filesCount": {"en":"{0} files reported", "ko":"{0}개 파일 변경 보고됨"},
  "card.question": {"en":"Decision needed", "ko":"필요한 결정"},
  "card.evidence": {"en":"Task details and evidence", "ko":"작업 상세·근거"},
  "card.workRequest": {"en": "Work request", "ko": "수행요청서"},
  "card.workReport": {"en": "Work report", "ko": "수행보고서"},
  "report.summary": {"en": "Summary", "ko": "요약"},
  "report.results": {"en": "Results", "ko": "결과"},
  "report.evidence": {"en": "Evidence", "ko": "근거"},
  "report.followup": {"en": "Follow-up", "ko": "후속 조치"},
  "card.original": {"en": "Original", "ko": "원문"},
  "card.criteria": {"en":"Completion criteria", "ko":"완료 기준"},
  "card.work": {"en":"Work execution", "ko":"수행 실행"},
  "card.verification": {"en":"Verification verdict", "ko":"검증 판정"},
  "card.verifier": {"en":"Verifier", "ko":"보조자 · 검증"},
  "card.verifierResult": {"en":"Verifier report", "ko":"검증 보고"},
  "card.checks": {"en":"Helper checks", "ko":"보조자 자체 검사"},
  "card.files": {"en":"Reported files", "ko":"보고된 변경 파일"},
  "card.records": {"en":"Open evidence records", "ko":"근거 기록 열기"},
  "card.owner": {"en":"Owner assessment", "ko":"담당자 판정"},
  "card.unrecorded": {"en":"Not recorded", "ko":"미기록"},
  "ui.agents.filter": {"en": "Helper filter", "ko": "보조자 필터"},
  "ui.agents.all": {"en":"All {0}", "ko":"전체 {0}"},
  "ui.agents.decisions": {"en":"Decision needed {0}", "ko":"결정 대기 {0}"},
  "ui.agents.failures": {"en":"Failed {0}", "ko":"실패 {0}"},
  "ui.questions.matches": {"en":"{0} matches · {1} loaded messages", "ko":"검색 결과 {0}개 · 불러온 메시지 {1}개"},
  "ui.questions.attachmentMatch": {"en":"Attachment match: {0}", "ko":"첨부파일 일치: {0}"},
  "ui.jump.search": {"en":"Search sent messages, answers and helpers", "ko":"보낸 메시지·답변·보조자 검색"},
  "ui.jump.matches": {"en":"{0} matches · messages {1} · answers {2} · helpers {3}", "ko":"검색 결과 {0}개 · 메시지 {1} · 답변 {2} · 보조자 {3}"},
  "ui.jump.scope.message": {"en":"Message", "ko":"메시지"},
  "ui.jump.scope.answer": {"en":"Answer", "ko":"답변"},
  "ui.jump.scope.helper": {"en":"Helper", "ko":"보조자"},
  "ui.jump.no.matches": {"en":"No message, answer or helper matches “{0}”.", "ko":"“{0}”에 맞는 메시지·답변·보조자가 없습니다."},
  "ui.empty.clear.search": {"en":"Clear search", "ko":"검색어 지우기"},
  "ui.empty.write.first": {"en":"Write the first message", "ko":"첫 메시지 쓰기"},
  "ui.empty.conversation.loading": {"en":"Loading this conversation…", "ko":"대화를 불러오는 중…"},
  "ui.empty.conversation.first": {"en":"No messages in this conversation yet.", "ko":"이 대화에는 아직 메시지가 없습니다."},
  "ui.shortcuts.quick.jump": {"en":"Quick jump (messages, answers, helpers)", "ko":"빠른 이동 (메시지·답변·보조자)"},
  "ui.model.default.lastRun": {"en":"Default setting: the model and effort of the last run ({0})", "ko":"기본값 설정: 마지막 실행({0})의 모델·노력"},
  "ui.shortcuts.question.previous": {"en":"Previous sent message", "ko":"이전 질문으로 이동"},
  "ui.shortcuts.question.next": {"en":"Next sent message", "ko":"다음 질문으로 이동"},
  "ui.shortcuts.send.now": {"en":"Send the waiting message now", "ko":"대기 메시지 지금 보내기"},
  "card.integration": {"en":"Integration", "ko":"통합 상태"},
  "card.remaining": {"en":"Remaining", "ko":"남은 작업"},
  "card.cleanupPending": {"en":"Cleanup pending", "ko":"정리 대기"},
  "ui.agents.attention": {"en":"Decision needed · Failed {0}", "ko":"결정 대기·실패 {0}"},
  "ui.agents.no.attention": {"en": "No helpers awaiting a decision or failed", "ko": "결정 대기·실패 상태의 보조자 없음"},
  "card.verificationUnknown": {"en":"No matching verification verdict", "ko":"해당 실행의 검증 판정 미확인"},
  "card.notRequested": {"en":"Not requested", "ko":"요청되지 않음"},
  "card.skipped": {"en":"Skipped by user decision", "ko":"사용자님 결정으로 생략"},
  "card.result.recorded": {"en":"Recorded result is empty", "ko":"결과 원본이 비어 있음"},
  "card.result.missing": {"en":"Result not recorded", "ko":"결과 미기록"},
  "card.result.error": {"en":"Result could not be read", "ko":"결과 조회 실패"},
  "card.phase.starting": {"en":"Starting", "ko":"시작 중"},
  "card.phase.preparing": {"en":"Preparing", "ko":"준비 중"},
  "card.phase.work-dispatching": {"en":"Assigning work", "ko":"작업 전달 중"},
  "card.phase.work-running": {"en":"Performing work", "ko":"작업 수행 중"},
  "card.phase.verification-dispatching": {"en":"Assigning verification", "ko":"검증 전달 중"},
  "card.phase.verification-running": {"en":"Verifying", "ko":"검증 중"},
  "card.phase.waiting-human": {"en":"Awaiting decision", "ko":"결정 대기"},
  "card.phase.integrating": {"en":"Integrating results", "ko":"결과 통합 중"},
  "card.phase.ended": {"en":"Ended", "ko":"종료"},
  "card.phase.control-plane-error": {"en":"Execution control error", "ko":"실행 제어 오류"},
  "output.responseReady": {"en": "Response received", "ko": "답변 수신"},
  "image.generated": {"en": "Generated image", "ko": "생성된 이미지"},
  "image.generating": {"en": "Generating image", "ko": "이미지 생성 중"},
  "image.missing": {"en": "No valid generated image returned · completion unconfirmed", "ko": "유효한 생성 이미지 없음 · 완료 미확인"},
  "image.delivery.pending": {"en": "Image display unconfirmed", "ko": "이미지 표시 미확인"},
  "image.delivery.displayed": {"en": "Image loaded", "ko": "이미지 표시 확인"},
  "image.delivery.failed": {"en": "Image display failed · completion unconfirmed", "ko": "이미지 표시 실패 · 완료 미확인"},
  "image.retryDisplay": {"en": "Retry display", "ko": "다시 표시"},
  "output.summary": {"en": "Responses {0} · In progress {1} · Decisions needed {2}", "ko": "답변 {0} · 진행 중 {1} · 결정 필요 {2}"},
  "output.request": {"en": "Request {0} · {1}", "ko": "요청 {0} · {1}"},
  "output.deliveryRequest": {"en": "Work result report", "ko": "작업 결과 보고"},
  "provider.switched": {"en": "The usage limit of {0} ran out, so these roles switched automatically: {1}.", "ko": "{0} 사용량이 소진되어 자동으로 전환했습니다: {1}."},
  "provider.switch.restored": {"en": "Usage is available again; every role uses its configured model.", "ko": "사용량이 다시 확보되어 모든 역할이 설정된 모델로 돌아갑니다."},
  "provider.handoff.quota": {"en": "\"{0}\" stopped at the usage limit of {1} and continues on {2}.", "ko": "‘{0}’ 작업이 {1} 사용량 소진으로 멈춰 {2}로 이어서 진행합니다."},
  "output.conflict": {"en": "Conflicting results — confirmation needed", "ko": "결과 불일치 · 확인 필요"},
  "feedback.ready": {"en": "No active execution", "ko": "실행 중인 작업 없음"},
  "feedback.waiting": {"en": "Waiting for execution update", "ko": "실행 상태 갱신 대기"},
  "helperBoard.recordedState.running": {"en": "Running", "ko": "실행 중"},
  "helperBoard.recordedState.waiting": {"en": "Waiting", "ko": "대기"},
  "helperBoard.recordedState.blocked": {"en": "Blocked", "ko": "막힘"},
  "helperBoard.recordedState.decision": {"en": "Human decision needed", "ko": "사용자 결정 대기"},
  "helperBoard.recordedState.completed": {"en": "Completed", "ko": "완료"},
  "helperBoard.recordedState.failed": {"en": "Failed", "ko": "실패"},
  "helperBoard.recordedState.cancelled": {"en": "Cancelled", "ko": "취소"},
  "helperBoard.recordedState.unknown": {"en": "Unconfirmed", "ko": "미확인"},
  "helperBoard.recordedState.pending": {"en": "Pending", "ko": "대기"},
  "helperBoard.recordedState.queued": {"en": "Queued", "ko": "대기열"},
  "helperBoard.recordedState.verifying": {"en": "Verifying", "ko": "검사 중"},
  "helperBoard.checksPerformed": {"en": "Executed", "ko": "실행함"},
  "helperBoard.checksNotRun": {"en": "Not executed", "ko": "실행하지 않음"},
  "helperBoard.recordedVerification": {"en": "Recorded Verification decision", "ko": "기록된 독립 검사 판단"},
  "helperBoard.verificationPass": {"en": "Pass (recorded)", "ko": "통과 기록"},
  "helperBoard.verificationFail": {"en": "Fail (recorded)", "ko": "실패 기록"},
  "helperBoard.verifiedWork": {"en": "Inspected Work run", "ko": "검사 대상 Work 실행"},
  "helperBoard.finding": {"en": "Finding · evidence · correction", "ko": "지적 · 근거 · 수정 제안"},
  "helperBoard.view": {"en": "View", "ko": "보기"},
  "helperBoard.workers": {"en": "Agents", "ko": "보조자"},
  "helperBoard.taskDomain": {"en": "Task domain", "ko": "작업 도메인"},
  "helperBoard.domain": {"en": "Domain", "ko": "도메인"},
  "helperBoard.membershipRequired": {"en": "Domain required", "ko": "소속 지정 필요"},
  "helperBoard.membershipUnknown": {"en": "Domain list unavailable", "ko": "소속 확인 불가"},
  "helperBoard.membershipChoose": {"en": "Choose a domain…", "ko": "소속 분류 선택…"},
  "helperBoard.membershipRecordedOption": {"en": "{0} (recorded)", "ko": "{0} (기록된 분류)"},
  "helperBoard.membershipCreate": {"en": "Create “{0}” and place here", "ko": "‘{0}’ 분류를 만들어 지정"},
  "helperBoard.membershipRequiredError": {"en": "Every agent belongs to a named domain; choose one", "ko": "모든 보조자는 이름 있는 분류에 소속되어야 합니다. 분류를 선택하십시오"},
  "helperBoard.domainReserved": {"en": "Enter a name for a real work area", "ko": "실제 작업 영역을 나타내는 이름을 입력하십시오"},
  "helperBoard.activity": {"en": "Observed run state", "ko": "관찰된 실행 상태"},
  "helperBoard.workState": {"en": "Task work state", "ko": "작업 상태"},
  "helperBoard.verificationState": {"en": "Verification state", "ko": "독립 검사 상태"},
  "helperBoard.integrationState": {"en": "Integration state", "ko": "반영 상태"},
  "helperBoard.result": {"en": "Result", "ko": "결과"},
  "helperBoard.resultOriginal": {"en": "Open original result", "ko": "결과 원본 열기"},
  "helperBoard.resultEmpty": {"en": "Recorded result is empty", "ko": "결과 원본이 비어 있음"},
  "helperBoard.resultError": {"en": "Result could not be read: {0}", "ko": "결과를 읽지 못했습니다: {0}"},
  "helperBoard.artifacts": {"en": "Artifacts · recorded changed paths", "ko": "산출물 · 기록된 변경 경로"},
  "helperBoard.checks": {"en": "Own checks", "ko": "자체 검사"},
  "helperBoard.issues": {"en": "Remaining issues · see original result", "ko": "남은 문제 · 결과 원본 참조"},
  "helperBoard.returnList": {"en": "Back to list", "ko": "목록으로 돌아가기"},
  "helperBoard.taskDetail": {"en": "Show in task list", "ko": "작업 목록에서 보기"},
  "helperBoard.workerDetail": {"en": "Show assigned agents", "ko": "배정 보조자 보기"},
  "helperBoard.unassigned": {"en": "Unassigned", "ko": "미배정"},
  "helperBoard.domainWorkers": {"en": "Agents {0}", "ko": "보조자 {0}"},
  "helperBoard.assignments": {"en": "{0} assignments", "ko": "배정 {0}건"},
  "helperBoard.runIdentity": {"en": "Result source · agent / run", "ko": "결과 출처 · 보조자 / 실행"},
  "helperBoard.notRequested": {"en": "Not requested", "ko": "요청되지 않음"},
  "helperBoard.humanSkipped": {"en": "Human skipped", "ko": "사용자 생략"},
  "helperBoard.executionMissing": {"en": "Run state unconfirmed", "ko": "실행 상태 미확인"},
  "helperBoard.refresh": {"en": "Refresh", "ko": "새로고침"},
  "helperBoard.center": {"en": "Work", "ko": "작업"},
  "control.home": {"en": "Settings", "ko": "설정"},
  "control.home.legacy": {"en": "Control Center", "ko": "제어화면"},
  "control.home.shortcuts": {"en":"Open a screen", "ko":"기능 화면 열기"},
  "control.home.projectPending": {"en":"Connecting to project…", "ko":"프로젝트 연결 중…"},
  "control.home.openPanel": {"en":"Open", "ko":"열기"},
  "tools.title": {"en":"Tools", "ko":"도구"},
  "tools.agentCatalog": {"en":"Agent tools", "ko":"에이전트 도구"},
  "developer.tab": {"en":"Developer", "ko":"개발자"},
  "developer.apply": {"en":"Apply the sandbox build to this project now", "ko":"샌드박스 환경을 이 프로젝트에 즉시 반영"},
  "developer.apply.running": {"en":"Starting…", "ko":"반영을 시작하는 중…"},
  "developer.apply.stage.package": {"en":"Packaging the extension…", "ko":"익스텐션 패키지를 만드는 중…"},
  "developer.apply.stage.plugin": {"en":"Preparing the plugin…", "ko":"플러그인을 준비하는 중…"},
  "developer.apply.stage.install": {"en":"Installing the extension…", "ko":"익스텐션을 설치하는 중…"},
  "developer.apply.done": {"en":"Applied. Reload the window to use it.", "ko":"반영했습니다. 창을 다시 불러오면 적용됩니다."},
  "developer.apply.failed": {"en":"Could not apply: {0}", "ko":"반영하지 못했습니다: {0}"},
  "developer.reload": {"en":"Reload window", "ko":"창 다시 불러오기"},
  "imageTool.title": {"en":"Image size and format", "ko":"이미지 크기·형식 변환"},
  "imageTool.pick": {"en":"Choose image…", "ko":"이미지 선택…"},
  "imageTool.empty": {"en":"Choose or drop a PNG, JPG, WebP or GIF image.", "ko":"PNG·JPG·WebP·GIF 이미지를 선택하거나 여기에 끌어다 놓아 주세요."},
  "imageTool.width": {"en":"Width (px)", "ko":"너비(px)"},
  "imageTool.height": {"en":"Height (px)", "ko":"높이(px)"},
  "imageTool.keepRatio": {"en":"Keep aspect ratio", "ko":"비율 유지"},
  "imageTool.format": {"en":"Format", "ko":"형식"},
  "imageTool.save": {"en":"Save as new file", "ko":"새 파일로 저장"},
  "imageTool.saved": {"en":"Saved {0}.", "ko":"{0} 파일로 저장했습니다."},
  "imageTool.unsupported": {"en":"Only PNG, JPG, WebP and GIF images can be used.", "ko":"PNG·JPG·WebP·GIF 이미지만 사용할 수 있습니다."},
  "imageTool.unreadable": {"en":"Could not read this image.", "ko":"이미지를 읽지 못했습니다."},
  "tools.loading": {"en":"Loading the tool list…", "ko":"도구 목록을 불러오고 있습니다…"},
  "tools.unavailable": {"en":"The connected plugin has no tool catalog. Update the plugin.", "ko":"연결된 플러그인에 도구 목록이 없습니다. 플러그인을 갱신해 주세요."},
  "tools.retry": {"en":"Try again", "ko":"다시 시도"},
  "tools.search": {"en":"Search tools", "ko":"도구 검색"},
  "tools.count": {"en":"{0} tools", "ko":"도구 {0}개"},
  "tools.noMatch": {"en":"No tool matches the search.", "ko":"검색과 일치하는 도구가 없습니다."},
  "tools.command": {"en":"Command", "ko":"명령"},
  "tools.roles": {"en":"Available to", "ko":"사용 가능"},
  "tools.argument.required": {"en":"required", "ko":"필수"},
  "tools.noArguments": {"en":"No arguments. The project and run are bound automatically.", "ko":"인자가 없습니다. 프로젝트와 실행 정보는 자동으로 연결됩니다."},
  "tools.role.all": {"en":"All roles", "ko":"모든 역할"},
  "tools.role.main": {"en":"Owner", "ko":"담당자"},
  "tools.role.work": {"en":"Helper · Build", "ko":"보조자 · 개발"},
  "tools.role.explore": {"en":"Helper · Explore", "ko":"보조자 · 탐색"},
  "tools.role.verification": {"en":"Helper · Verify", "ko":"보조자 · 검증"},
  "tools.effect.read": {"en":"Read", "ko":"읽기"},
  "tools.effect.records": {"en":"Records", "ko":"기록"},
  "tools.effect.project": {"en":"Changes", "ko":"변경"},
  "tools.effect.read.title": {"en":"Changes nothing", "ko":"아무것도 바꾸지 않습니다"},
  "tools.effect.records.title": {"en":"Writes runtime records only (messages, memory, lessons)", "ko":"실행 기록(메시지·메모리·교훈)만 씁니다"},
  "tools.effect.project.title": {"en":"May change project files or start work", "ko":"프로젝트 파일을 바꾸거나 작업을 시작할 수 있습니다"},
  "tools.group.image": {"en":"Images", "ko":"이미지"},
  "tools.group.messages": {"en":"Team messages", "ko":"팀 메시지"},
  "tools.group.memory": {"en":"Shared memory", "ko":"공유 메모리"},
  "tools.group.documents": {"en":"Documents", "ko":"문서"},
  "tools.group.lessons": {"en":"Lessons", "ko":"교훈"},
  "tools.group.runs": {"en":"Runs and records", "ko":"실행·기록"},
  "tools.group.evidence": {"en":"Evidence", "ko":"근거"},
  "tools.group.testing": {"en":"Testing", "ko":"테스트"},
  "tools.group.diagrams": {"en":"Diagrams", "ko":"다이어그램"},
  "tools.group.owner": {"en": "Owner work flow", "ko": "담당자 작업 흐름"},
  "tools.group.domains": {"en":"Domains", "ko":"도메인"},
  "connections.title": {"en":"Connections", "ko":"연결"},
  "connections.empty": {"en":"Sign in to external services here so owners and helpers can use them.", "ko":"외부 서비스에 로그인해 담당자와 보조자가 사용할 수 있도록 이 화면에서 연결할 예정입니다."},
  "connections.pending": {"en":"Coming soon", "ko":"준비 중"},
  "control.home.tools": {"en":"Tools and resources", "ko":"도구 및 자료"},
  "control.home.connections": {"en": "Accounts and connections", "ko": "계정·연결 관리"},
  "control.home.settings": {"en": "Settings", "ko": "설정"},
  "control.home.missing": {"en": "This item is no longer available.", "ko": "해당 자료를 찾을 수 없습니다."},
  "control.home.unavailable": {"en": "Current session status is unavailable.", "ko": "현재 세션 상태를 확인할 수 없습니다."},

  "helperBoard.chat": {"en": "Back to chat", "ko": "채팅으로 돌아가기"},
  "helperBoard.run": {"en": "Agent run", "ko": "보조자 실행"},
  "helperBoard.records": {"en": "Execution records", "ko": "실행 기록"},
  "helperBoard.feedback": {"en": "Add feedback reference", "ko": "피드백 참조 추가"},
  "helperBoard.scope": {"en": "Conversation", "ko": "대화"},
  "helperBoard.status": {"en": "Status", "ko": "상태"},
  "helperBoard.search": {"en": "Search", "ko": "검색"},
  "helperBoard.tasks": {"en": "Tasks", "ko": "작업"},
  "helperBoard.all": {"en": "All", "ko": "전체"},
  "helperBoard.unrecorded": {"en": "Not recorded", "ko": "기록 없음"},
  "helperBoard.unconfirmed": {"en": "Unconfirmed", "ko": "미확인"},
  "helperBoard.confirmed": {"en": "Confirmed", "ko": "확인됨"},
  "helperBoard.request": {"en": "Request · Original and interpretation", "ko": "요청 · 원문과 해석"},
  "helperBoard.success": {"en": "Success criteria", "ko": "완료 기준"},
  "helperBoard.updated": {"en": "Record updated", "ko": "기록 갱신 시각"},
  "helperBoard.assignment": {"en": "Assignment and session", "ko": "배정과 세션"},
  "helperBoard.boundary": {"en": "Write boundary", "ko": "쓰기 범위"},
  "helperBoard.dependencies": {"en": "Dependencies", "ko": "의존 관계"},
  "helperBoard.none": {"en": "None recorded", "ko": "기록된 항목 없음"},
  "helperBoard.sources": {"en": "Sources and revisions", "ko": "입력 출처와 리비전"},
  "helperBoard.ownership": {"en": "Resource ownership", "ko": "자원 소유권"},
  "helperBoard.parallel": {"en": "Parallel candidate", "ko": "병렬 후보"},
  "helperBoard.candidate": {"en": "Confirmed candidate · Not an execution event", "ko": "확인된 후보 · 실행 이벤트와 구분"},
  "helperBoard.sequential": {"en": "Sequential / Not a parallel candidate", "ko": "순차 / 병렬 후보 아님"},
  "helperBoard.accounting": {"en": "Cache is part of input; reasoning is part of output. Missing usage is unknown; no total is inferred.", "ko": "캐시는 입력의 일부이고 추론은 출력의 일부입니다. 누락된 사용량은 미확인이며 합계를 추정하지 않습니다."},
  "helperBoard.loading": {"en": "Reading runtime records…", "ko": "런타임 기록 조회 중…"},
  "helperBoard.error": {"en": "Records could not be refreshed: {0}", "ko": "기록을 갱신하지 못했습니다: {0}"},
  "helperBoard.stale": {"en": "Saved view · Current runtime state unconfirmed", "ko": "저장된 화면 · 현재 런타임 상태 미확인"},
  "helperBoard.feedback.reference": {"en": "Feedback reference · time {0}\nworkflow {1} · task {2}\nruns {3}\nObserved problem: ", "ko": "피드백 참조 · 시각 {0}\nworkflow {1} · task {2}\nruns {3}\n관찰한 문제: "},
  "helperBoard.status.running": {"en": "Running", "ko": "실행 중"},
  "helperBoard.status.waiting": {"en": "Waiting", "ko": "대기"},
  "helperBoard.status.blocked": {"en": "Blocked", "ko": "막힘"},
  "helperBoard.status.decision": {"en": "Human decision needed", "ko": "사용자 결정 필요"},
  "helperBoard.status.completed": {"en": "Completed · Receipt recorded", "ko": "완료 · receipt 기록"},
  "helperBoard.status.failed": {"en": "Failed", "ko": "실패"},
  "helperBoard.status.cancelled": {"en": "Cancelled", "ko": "중단"},
  "helperBoard.status.unknown": {"en": "Unconfirmed / Historical record", "ko": "미확인 / 과거 기록"},
  "helperBoard.filterStatus.verifying": {"en": "Verifying", "ko": "검사 중"},
  "helperBoard.filterStatus.completed": {"en": "Completed", "ko": "완료"},
  "helperBoard.filterStatus.cancelled": {"en": "Cancelled", "ko": "취소"},
  "helperBoard.filterStatus.unknown": {"en": "Unknown", "ko": "미확인"},
  "helperBoard.filterStatus.decision": {"en": "Human decision pending", "ko": "사용자 결정 대기"},
  "helperBoard.showHidden": {"en": "Show hidden agents", "ko": "숨긴 보조자 표시"},
  "helperBoard.hideWorker": {"en": "Hide from list", "ko": "목록에서 숨기기"},
  "helperBoard.showWorker": {"en": "Show in list again", "ko": "목록에 다시 표시"},
  "helperBoard.hiddenWorker": {"en": "Hidden", "ko": "숨김"},
  "helperBoard.filters": {"en": "Filters", "ko": "필터"},
  "inputQueue.status.awaiting-answer": {"en": "Awaiting answer", "ko": "질문 응답 대기"},
  "inputQueue.status.queued-for-instance": {"en": "Waiting for an instance slot", "ko": "인스턴스 고용 대기"},
  "inputQueue.wait.employment-limit": {"en": "Waiting for an employment slot", "ko": "고용 상한 해제 대기"},
  "inputQueue.wait.dependency-failed": {"en": "Dependency failed; action required", "ko": "선행 작업 실패 · 조치 필요"},
  "inputQueue.wait.heartbeat-timeout": {"en": "Heartbeat timed out; execution retained", "ko": "하트비트 지연 · 실행 보존 중"},
  "inputQueue.wait.observation-unavailable": {"en": "Status temporarily unavailable", "ko": "실행 상태 조회 불가"},
  "inputQueue.wait.start-uncertain": {"en": "Start acknowledgement unconfirmed", "ko": "시작 접수 확인 대기"},
  "inputQueue.wait.termination-unconfirmed": {"en": "Waiting for process exit confirmation", "ko": "프로세스 종료 확인 대기"},
  "inputQueue.wait.operator-error": {"en": "Operator action failed; retained for recovery", "ko": "사용자 조치 실패 · 복구 상태 보존"},
  "inputQueue.wait.resource": {"en": "Waiting for resource owner", "ko": "자원 소유자 대기"},
  "inputQueue.wait.dependency": {"en": "Waiting for dependency", "ko": "선행 작업 대기"},
  "inputQueue.status.decomposed": {"en": "Separated into intents", "ko": "인텐트 분리됨"},
  "inputQueue.status.accepted": {"en": "Accepted", "ko": "접수됨"},
  "inputQueue.status.planning": {"en": "Planning", "ko": "계획 중"},
  "inputQueue.status.delegated": {"en": "With agents", "ko": "수행 중"},
  "inputQueue.status.awaiting-synthesis": {"en": "Awaiting owner summary", "ko": "담당자 정리 대기"},
  "inputQueue.status.completed": {"en": "Completed", "ko": "완료"},
  "inputQueue.status.cancelling": {"en": "Cancelling", "ko": "취소 중"},
  "inputQueue.status.cancelled": {"en": "Cancelled", "ko": "취소됨"},
  "inputQueue.status.awaiting-approval": {"en": "Awaiting approval", "ko": "승인 대기"},
  "inputQueue.status.ready": {"en": "Ready to start", "ko": "시작 대기"},
  "inputQueue.status.dispatched": {"en": "Dispatched", "ko": "보조자 배정됨"},
  "inputQueue.status.running": {"en": "Running", "ko": "실행 중"},
  "inputQueue.status.cancel-requested": {"en": "Cancel requested", "ko": "취소 요청됨"},
  "inputQueue.status.failed": {"en": "Failed", "ko": "실패"},
  "inputQueue.wait.approval": {"en": "waiting for approval", "ko": "승인 대기"},
  "inputQueue.wait.dispatch": {"en": "waiting for dispatch", "ko": "배정 대기"},
  "inputQueue.wait.worker-start": {"en": "waiting for the agent to start", "ko": "보조자 시작 대기"},
  "inputQueue.wait.cancellation": {"en": "waiting for cancellation", "ko": "취소 처리 대기"},
  "inputQueue.wait.question": {"en": "waiting for an answer", "ko": "질문 응답 대기"},
  "helperBoard.filtersApplied": {"en": "Filters · {0} applied", "ko": "필터 · {0}개 적용"},
  "helperBoard.dragFiltered": {"en": "Clear search and filters to drag agents between domains, or use the domain menu in the agent detail.", "ko": "보조자를 끌어 분류를 옮기려면 검색·필터를 지우거나 보조자 상세의 도메인 메뉴를 사용하십시오."},
  "helperBoard.modelUnrecorded": {"en": "Model not recorded", "ko": "모델 기록 없음"},
  "helperBoard.providerDefault": {"en": "{0} · default model", "ko": "{0} · 기본 모델"},
  "helperBoard.purposeUnset": {"en": "Employment purpose not recorded", "ko": "고용 목적 기록 없음"},
  "helperBoard.purposeReason": {"en": "Assignment reason: {0}", "ko": "배정 근거: {0}"},
  "helperBoard.assignedFor": {"en": "Employment purpose", "ko": "고용 목적"},
  "helperBoard.teamDocumentMissing": {"en": "The run {1} has no recorded {0}", "ko": "실행 {1}에 기록된 {0} 파일이 없습니다"},
  "helperBoard.scopeLabel": {"en": "Agents shown", "ko": "표시할 보조자"},
  "helperBoard.scopeActive": {"en": "Active · attention {0}", "ko": "진행·주의 {0}"},
  "helperBoard.scopeAll": {"en": "All {0}", "ko": "전체 {0}"},
  "helperBoard.scopeSearchAll": {"en": "Searching looks at every agent", "ko": "검색은 전체 보조자에서 찾습니다"},
  "helperBoard.scopeActiveEmpty": {"en": "No agent is running, queued, waiting for a decision or failed.", "ko": "실행 중·대기·결정 필요·실패 상태인 보조자가 없습니다."},
  "helperBoard.scopeShowAll": {"en": "Show all agents", "ko": "전체 보조자 보기"},
  "helperBoard.waitHuman": {"en": "Waiting for your decision", "ko": "사용자님 결정 대기"},
  "helperBoard.waitBlocked": {"en": "Blocked by an unconfirmed input", "ko": "확인되지 않은 입력으로 대기"},
  "helperBoard.waitQueued": {"en": "Queued behind earlier work", "ko": "앞 작업 뒤에서 대기"},
  "helperBoard.waitUncertain": {"en": "Records could not be read", "ko": "기록을 읽을 수 없음"},
  "helperBoard.waitRunning": {"en": "Running", "ko": "실행 중"},
  "helperBoard.teamFailed": {"en": "{0} failed", "ko": "실패 {0}"},
  "helperBoard.teamOnly": {"en": "Agents without task records", "ko": "작업 기록 없는 보조자"},
  "helperBoard.teamOnlyNote": {"en": "runs outside tasks", "ko": "과제 밖 실행"},
  "helperBoard.teamRuns": {"en": "{0} runs", "ko": "실행 {0}회"},
  "helperBoard.teamLatestRun": {"en": "Latest run · {0}", "ko": "최근 실행 · {0}"},
  "helperBoard.teamHistory": {"en": "Run history (team records)", "ko": "실행 기록 (팀 기록)"},
  "helperBoard.teamUnsupported": {"en": "The installed plugin has no team records yet; this history comes from the existing task records.", "ko": "설치된 plugin이 아직 팀 기록을 지원하지 않습니다. 이 이력은 기존 작업 기록입니다."},
  "helperBoard.teamError": {"en": "Team records could not be read: {0}", "ko": "팀 기록을 읽지 못했습니다: {0}"},
  "helperBoard.teamTotals": {"en": "{0} tasks · {1} runs", "ko": "과제 {0}개 · 실행 {1}회"},
  "helperBoard.teamCurrent": {"en": "Current · {0}", "ko": "현재 · {0}"},
  "helperBoard.teamPast": {"en": "History · {0}", "ko": "누적 이력 · {0}"},
  "helperBoard.receiptDoc": {"en": "Receipt", "ko": "영수증"},
  "helperBoard.receiptMissing": {"en": "No receipt", "ko": "영수증 없음"},
  "helperBoard.trigger.initial": {"en": "First run", "ko": "첫 실행"},
  "helperBoard.trigger.revision": {"en": "Revision", "ko": "수정"},
  "helperBoard.trigger.steering": {"en": "Added instruction", "ko": "추가 지시"},
  "helperBoard.trigger.decision-answer": {"en": "Decision answered", "ko": "결정 답변"},
  "helperBoard.trigger.receipt-recovery": {"en": "Receipt recovery", "ko": "receipt 복구"},
  "helperBoard.trigger.handoff": {"en": "Handoff", "ko": "이관"},
  "helperBoard.trigger.verification": {"en": "Verification", "ko": "검증"},
  "helperBoard.trigger.untracked": {"en": "Untracked", "ko": "추적 안 됨"},
  "helperBoard.resizePanes": {"en": "Resize list and detail · Arrow keys adjust, Home restores the default width", "ko": "목록·상세 너비 조절 · 방향키로 조절, Home으로 기본 너비 복원"},
  "helperBoard.workCurrent": {"en": "Now", "ko": "현재"},
  "helperBoard.workResult": {"en": "Result", "ko": "결과"},
  "helperBoard.requestDoc": {"en": "Request", "ko": "요청서"},
  "helperBoard.reportDoc": {"en": "Report", "ko": "보고서"},
  "helperBoard.openRequest": {"en": "Open work request", "ko": "수행요청서 열기"},
  "helperBoard.openReport": {"en": "Open work report", "ko": "수행보고서 열기"},
  "helperBoard.requestMissing": {"en": "No request", "ko": "요청서 없음"},
  "helperBoard.reportMissing": {"en": "No report", "ko": "보고서 없음"},
  "helperBoard.reportPending": {"en": "Report not yet", "ko": "보고서 작성 전"},
  "helperBoard.openModelSession": {"en": "Open model session", "ko": "모델 세션 열기"},
  "helperBoard.sessionNoRun": {"en": "No recorded run to open", "ko": "열 수 있는 실행 기록 없음"},
  "helperBoard.sessionNoMain": {"en": "Owner conversation not recorded; the session cannot be opened", "ko": "담당자 대화 기록이 없어 세션을 열 수 없음"},
  "helperBoard.openWorker": {"en": "Open agent details · {0} · {1}", "ko": "보조자 상세 열기 · {0} · {1}"},
  "helperBoard.removeUnavailable": {"en": "Removal unavailable: the domain list is not loaded", "ko": "삭제 불가: 분류 목록을 불러오지 못함"},
  "helperBoard.resultUncollected": {"en": "Result not collected", "ko": "결과 미수집"},
  "helperBoard.agentIdentity": {"en": "Agent ID {0}", "ko": "에이전트 ID {0}"},
  "helperBoard.columnWorker": {"en": "Agent", "ko": "보조자"},
  "helperBoard.columnTitle": {"en": "Title", "ko": "제목"},
  "helperBoard.columnStatus": {"en": "Status", "ko": "상태"},
  "helperBoard.columnHistory": {"en": "History", "ko": "작업내역"},
  "helperBoard.historyCount": {"en": "Tasks {0}", "ko": "작업내역 {0}"},
  "helperBoard.historyOpen": {"en": "Open the task history of {0} ({1} tasks)", "ko": "{0}의 작업내역 열기 ({1}건)"},
  "helperBoard.workerActionFailed": {"en": "Failed: {0}", "ko": "실패: {0}"},
  "helperBoard.workerBusy": {"en": "This agent's previous action is still in progress.", "ko": "이 보조자에 대한 이전 조작이 아직 진행 중입니다."},
  "helperBoard.confirmStop": {"en": "Force stop task {1} of {0}? The running process ends and the task is not restarted. Records and written files are kept.", "ko": "{0}의 작업 {1}을 강제 종료할까요? 실행 중인 프로세스가 종료되고 작업은 다시 시작되지 않습니다. 기록과 이미 작성된 파일은 보존됩니다."},
  "helperBoard.confirmRemove": {"en": "Remove {0} from the agent list? Its tasks, runs, results and artifacts are kept and stay visible in the task view.", "ko": "{0}을 보조자 목록에서 삭제할까요? 작업·실행·결과·산출물은 보존되며 작업 보기에서 계속 볼 수 있습니다."},
  "helperBoard.forceStop": {"en": "Force stop", "ko": "강제 종료"},
  "helperBoard.removeWorker": {"en": "Remove agent", "ko": "보조자 삭제"},
  "helperBoard.reorderWorker": {"en": "Move {0} ({1} of {2}): drag to another place in this group, or press ↑/↓", "ko": "{0} 순서 이동 ({2}개 중 {1}번째): 이 분류 안의 다른 자리로 끌거나 ↑/↓ 키를 누르십시오"},
  "helperBoard.domainOrderFailed": {"en": "Could not save domain order: {0}", "ko": "분류 순서를 저장하지 못했습니다: {0}"},
  "helperBoard.orderFailed": {"en": "The agent order could not be saved: {0}", "ko": "보조자 순서를 저장하지 못했습니다: {0}"},
  "helperBoard.stopping": {"en": "Stopping…", "ko": "종료 중…"},
  "helperBoard.removing": {"en": "Removing…", "ko": "삭제 중…"},
  "helperBoard.removeBlocked": {"en": "Stop the running task before removing this agent.", "ko": "실행 중인 작업을 먼저 종료해야 삭제할 수 있습니다."},
  "helperBoard.removedWorker": {"en": "Removed from the agent list", "ko": "보조자 목록에서 삭제됨"},
  "helperBoard.workerTasks": {"en": "Tasks · newest first", "ko": "작업 내역 · 최신순"},
  "helperBoard.runningNow": {"en": "Running now", "ko": "지금 실행 중"},
  "helperBoard.latestTask": {"en": "Latest task", "ko": "최근 작업"},
  "helperBoard.workHistory": {"en": "Work history · newest first", "ko": "작업 이력 · 최신순"},
  "helperBoard.currentTask": {"en": "Current task", "ko": "현재 작업"},
  "helperBoard.workerInfo": {"en": "Identities and assignment basis", "ko": "식별 정보·배정 근거"},
  "helperBoard.manage": {"en": "Manage", "ko": "관리"},
  "helperBoard.commandEmpty": {"en": "Write an instruction to send.", "ko": "보낼 지시를 입력하십시오."},
  "helperBoard.commandManyRunning": {"en": "Target: {0} running tasks; no single target, so nothing can be sent", "ko": "대상: 실행 중 작업 {0}개 · 대상을 하나로 정할 수 없어 보낼 수 없습니다"},
  "helperBoard.commandLog": {"en": "Delivery record · {0}", "ko": "전달 기록 · {0}"},
  "helperBoard.commandTitle": {"en": "Instruction to this agent", "ko": "보조자에게 지시"},
  "helperBoard.commandPlaceholder": {"en": "Instruction for this agent", "ko": "보조자에게 보낼 지시"},
  "helperBoard.commandSend": {"en": "Send", "ko": "보내기"},
  "helperBoard.commandSending": {"en": "Sending…", "ko": "보내는 중…"},
  "helperBoard.commandToRunning": {"en": "Target: running task {0} (addition)", "ko": "대상: 실행 중 작업 {0} (추가 지시)"},
  "helperBoard.commandToIdle": {"en": "Target: new task in this agent's session", "ko": "대상: 같은 세션의 새 작업"},
  "helperBoard.commandFailed": {"en": "Not sent: {0}", "ko": "전송 실패: {0}"},
  "helperBoard.commandAccepted": {"en": "Accepted", "ko": "접수됨"},
  "helperBoard.commands": {"en": "Commands sent to the agent", "ko": "보조자에게 전달한 명령"},
  "helperBoard.commandRequest": {"en": "Task request", "ko": "작업 요청"},
  "helperBoard.commandAddition": {"en": "Addition", "ko": "추가 지시"},
  "helperBoard.commandQueued": {"en": "Waiting for delivery", "ko": "전달 대기"},
  "helperBoard.commandDelivered": {"en": "Delivered", "ko": "전달됨"},
  "helperBoard.commandUndelivered": {"en": "Not delivered · task ended", "ko": "미전달 · 작업 종료"},
  "helperBoard.commandNotSent": {"en": "Not sent", "ko": "전송 안 됨"},
  "helperBoard.senderHuman": {"en": "You", "ko": "사용자"},
  "helperBoard.senderMain": {"en": "Owner", "ko": "담당자"},
  "helperBoard.senderAi": {"en": "AI", "ko": "AI"},
  "helperBoard.senderUnknown": {"en": "Sender not recorded", "ko": "보낸 주체 기록 없음"},
  "helperBoard.openTask": {"en": "Open task details", "ko": "작업 상세 열기"},
  "helperBoard.backToWorker": {"en": "Back to agent", "ko": "보조자로 돌아가기"},
  "helperBoard.noWorkerTasks": {"en": "No recorded tasks", "ko": "기록된 작업 없음"},
  "helperBoard.domainAdd": {"en": "New domain", "ko": "새 분류"},
  "helperBoard.domainProvisional": {"en": "Name not set", "ko": "이름 미정"},
  "helperBoard.domainUnnamed": {"en": "Unnamed domain", "ko": "이름 없는 분류"},
  "helperBoard.domainName": {"en": "Domain name", "ko": "분류 이름"},
  "helperBoard.domainRename": {"en": "Rename {0}", "ko": "{0} 이름 변경"},
  "helperBoard.domainAdopt": {"en": "Add {0} to the domain list", "ko": "{0}을 분류 목록에 추가"},
  "helperBoard.domainMembership": {"en": "Domain of {0}", "ko": "{0}의 소속 분류"},
  "helperBoard.domainByHuman": {"en": "Set by you", "ko": "사용자 지정"},
  "helperBoard.domainByAi": {"en": "Set by AI", "ko": "AI 지정"},
  "helperBoard.domainRecorded": {"en": "From the assignment record: {0}", "ko": "배정 기록 기준: {0}"},
  "helperBoard.domainTaken": {"en": "A domain with this name already exists.", "ko": "같은 이름의 분류가 이미 있습니다."},
  "helperBoard.domainConflict": {"en": "Domains changed meanwhile. The latest list is shown; try again.", "ko": "그사이 분류가 바뀌었습니다. 최신 목록을 표시했으니 다시 시도해 주십시오."},
  "helperBoard.domainEmpty": {"en": "Enter a name.", "ko": "이름을 입력해 주십시오."},
  "helperBoard.domainFailed": {"en": "Could not save: {0}", "ko": "저장하지 못했습니다: {0}"},
  "helperBoard.domainsUnavailable": {"en": "Domains could not be read: {0}", "ko": "분류를 읽지 못했습니다: {0}"},
  "helperBoard.save": {"en": "Save", "ko": "저장"},
  "helperBoard.cancel": {"en": "Cancel", "ko": "취소"},
  "helperBoard.column.waiting": {"en": "Waiting", "ko": "대기"},
  "helperBoard.column.running": {"en": "Running", "ko": "실행 중"},
  "helperBoard.column.decision": {"en": "Decision needed · Blocked", "ko": "결정 필요 · 막힘"},
  "helperBoard.column.completed": {"en": "Completed", "ko": "완료"},
  "helperBoard.column.ended": {"en": "Failed · Cancelled", "ko": "실패 · 중단"},
  "helperBoard.column.unknown": {"en": "Unconfirmed", "ko": "미확인"},
  "helperBoard.column.verifying": {"en": "Verifying", "ko": "검사"},
  "helperBoard.status.verifying": {"en": "Work ended · Verification not decided", "ko": "작업 종료 · 검사 판정 전"},
  "helperBoard.summaryRequest": {"en": "Request", "ko": "요청"},
  "helperBoard.summaryProgress": {"en": "Progress", "ko": "진행"},
  "helperBoard.summaryResult": {"en": "Result", "ko": "결과"},
  "helperBoard.summaryProgressLine": {"en": "Work {0} · Verification {1}", "ko": "작업 {0} · 검사 {1}"},
  "helperBoard.reworkTitle": {"en": "Rework instruction", "ko": "재작업 지시"},
  "helperBoard.reworkPlaceholder": {"en": "What to change and how it will be judged done", "ko": "고칠 점과 완료 판단 기준"},
  "helperBoard.reworkSend": {"en": "Send rework", "ko": "재작업 보내기"},
  "helperBoard.reworkTarget": {"en": "Target: this task in {0}'s session", "ko": "대상: {0} 세션의 동일 작업"},
  "request.goal": {"en": "Goal", "ko": "수행 목표"},
  "request.form": {"en": "Request type", "ko": "요청 유형"},
  "request.baseline": {"en": "Work request", "ko": "수행요청서"},
  "request.internalNotification": {"en": "Internal execution notification", "ko": "내부 실행 알림"},
  "request.additions": {"en": "Additional requests ({0})", "ko": "추가 수행 요청 ({0})"},
  "request.noAdditions": {"en": "No additional requests recorded for this execution.", "ko": "이 실행에 연결된 추가 수행 요청이 없습니다."},
  "request.linkedTask": {"en": "Linked task", "ko": "연결된 작업"},
  "request.identity": {"en": "Request ID", "ko": "요청 ID"},
  "request.kind": {"en": "Request type", "ko": "요청 종류"},
  "request.kindRevision": {"en": "Correction", "ko": "수정 요청"},
  "request.kindAddition": {"en": "Additional instruction", "ko": "추가 지시"},
  "request.basedOn": {"en": "Based on", "ko": "기준 요청"},
  "request.linkedRevision": {"en": "Linked request revision", "ko": "연결 요청 회차"},
  "request.linkedRun": {"en": "Linked execution", "ko": "연결 실행"},
  "request.receivedAt": {"en": "Requested at", "ko": "요청 시각"},
  "request.delivery": {"en": "Delivery status", "ko": "전달 상태"},
  "request.content": {"en": "Requested changes", "ko": "변경 내용"},
  "request.reason": {"en": "Reason", "ko": "요청 사유"},
  "request.impact": {"en": "Impact on existing work", "ko": "기존 작업에 미치는 영향"},
  "request.changeOriginal": {"en": "Original additional request", "ko": "추가 요청 원문"},
  "request.scope": {"en": "Scope", "ko": "수행 범위"},
  "request.scopeDo": {"en": "Do", "ko": "해야 할 것"},
  "request.scopeDont": {"en": "Do not", "ko": "하지 말아야 할 것"},
  "request.notSpecified": {"en": "Not specified", "ko": "지정되지 않음"},
  "request.completion": {"en": "Completion criteria", "ko": "완료 기준"},
  "request.references": {"en": "References", "ko": "참고 자료"},
  "request.other": {"en": "Other content", "ko": "그 밖의 내용"},
  "request.changes": {"en": "Changes for this execution", "ko": "이번 실행까지의 수정"},
  "request.original": {"en": "Original execution request", "ko": "실행 요청 원문"},
  "request.metadata": {"en": "Recorded metadata (JSON)", "ko": "내부 기록 (JSON)"},
  "request.close": {"en": "Close request", "ko": "요청서 닫기"},
  "request.correctionNumber": {"en": "Correction {0}", "ko": "수정 {0}회"},
  "request.baseRevision": {"en": "Based on request revision {0}", "ko": "기준 요청 회차 {0}"},
  "request.attempt": {"en": "Attempt {0}", "ko": "실행 시도 {0}회"},
  "helperBoard.trigger.user-revision": {"en": "Requested correction", "ko": "수정 요청"},
  "helperBoard.trigger.verification-revision": {"en": "Verification repair", "ko": "검사 지적 수정"},
  "helperBoard.trigger.integration-repair": {"en": "Integration repair", "ko": "통합 문제 수정"},
  "helperBoard.reworkBusy": {"en": "The agent is running another task. Send rework after it ends, or add to that task from the agent detail.", "ko": "보조자가 다른 작업을 실행 중입니다. 끝난 뒤 보내거나 보조자 상세에서 실행 중 작업에 추가 지시하십시오."},
  "helperBoard.reworkNoWorker": {"en": "No assigned agent is recorded for this task.", "ko": "이 작업의 보조자 기록이 없습니다."},
  "helperBoard.reworkHistory": {"en": "Rework instructions", "ko": "재작업 지시 기록"},
  "helperBoard.commandRework": {"en": "Rework", "ko": "재작업"},
  "helperBoard.supervisionReport": {"en": "Supervision report", "ko": "감독 보고"},
  "helperBoard.supervisionVerdicts": {"en": "Unfinished tasks", "ko": "진행 중·정지 작업"},
  "helperBoard.supervisionAlerts": {"en": "Alerts", "ko": "즉시 알림"},
  "helperBoard.supervisionErrors": {"en": "Records that could not be read", "ko": "읽지 못한 기록"},
  "helperBoard.supervisionLoading": {"en": "Checking…", "ko": "확인 중…"},
  "helperBoard.supervisionRefresh": {"en": "Check again", "ko": "다시 확인"},
  "helperBoard.supervisionFailed": {"en": "Supervision could not be read: {0}", "ko": "감독 보고를 읽지 못했습니다: {0}"},
  "helperBoard.supervisionEmpty": {"en": "No unfinished tasks to judge", "ko": "판정할 진행 중 작업이 없습니다"},
  "helperBoard.supervisionBasis": {"en": "No recorded activity for {0} min is delayed, {1} min is stuck", "ko": "활동 기록 없이 {0}분이면 지연, {1}분이면 정체"},
  "helperBoard.supervisionTimes": {"en": "elapsed {0} · no activity {1}", "ko": "경과 {0} · 활동 없음 {1}"},
  "helperBoard.verdict.normal": {"en": "On track", "ko": "정상 진행"},
  "helperBoard.verdict.delayed": {"en": "Delayed", "ko": "지연"},
  "helperBoard.verdict.stuck": {"en": "Stuck", "ko": "정체"},
  "helperBoard.verdict.decision-needed": {"en": "Decision needed", "ko": "결정 필요"},
  "helperBoard.reason.decision-pending": {"en": "waiting for your decision", "ko": "사용자님 결정 대기"},
  "helperBoard.reason.no-progress": {"en": "no recorded activity", "ko": "기록된 활동 없음"},
  "helperBoard.reason.external-wait": {"en": "waiting on an external input", "ko": "외부 대기"},
  "helperBoard.reason.state-unknown": {"en": "state unconfirmed", "ko": "상태 미확인"},
  "helperBoard.reason.loopStopped": {"en": "stopped ({0})", "ko": "실행 정지 ({0})"},
  "helperBoard.reason.repeatedError": {"en": "same error {1} times ({0})", "ko": "같은 오류 {1}회 반복 ({0})"},
  "helperBoard.reason.repeatedVerificationFail": {"en": "Verification failed {0} times", "ko": "검사 실패 {0}회 반복"},
  "helperBoard.opState.assigned": {"en": "Assigned", "ko": "배정됨"},
  "helperBoard.opState.running": {"en": "Running", "ko": "실행 중"},
  "helperBoard.opState.waiting-external": {"en": "Waiting on external input", "ko": "외부 대기"},
  "helperBoard.opState.waiting-decision": {"en": "Waiting for a decision", "ko": "결정 대기"},
  "helperBoard.opState.blocked": {"en": "Blocked", "ko": "막힘"},
  "helperBoard.opState.execution-ended": {"en": "Execution ended", "ko": "실행 종료"},
  "helperBoard.opState.work-completed": {"en": "Work completed", "ko": "작업 완료"},
  "helperBoard.opState.check-passed": {"en": "Verification passed", "ko": "검사 통과"},
  "helperBoard.opState.unknown": {"en": "Unconfirmed", "ko": "미확인"},
  "helperBoard.decisionOpen": {"en": "Answer in its chat", "ko": "결정 응답 열기"},
  "helperBoard.decisionUnlinked": {"en": "No owner conversation is recorded for this task", "ko": "이 작업의 담당자 대화 기록이 없습니다"},
  "helperBoard.providerSwitch": {"en": "Provider handoff", "ko": "공급자 이관"},
  "helperBoard.handoffTitle": {"en": "Move the current task to a new session", "ko": "현재 작업을 새 세션으로 이관"},
  "helperBoard.handoffTask": {"en": "Task", "ko": "이관할 작업"},
  "helperBoard.handoffModel": {"en": "New model", "ko": "새 모델"},
  "helperBoard.handoffReason": {"en": "Reason", "ko": "사유"},
  "helperBoard.handoffReasonPlaceholder": {"en": "Why the task moves", "ko": "이관하는 이유"},
  "helperBoard.handoffSend": {"en": "Hand off", "ko": "이관"},
  "helperBoard.handoffing": {"en": "Handing off…", "ko": "이관 중…"},
  "helperBoard.handoffNote": {"en": "The running Work run stops first; the earlier session's records stay read-only.", "ko": "실행 중인 Work run을 먼저 멈추고, 이전 세션 기록은 읽기 전용으로 남습니다."},
  "helperBoard.handoffModelsLoading": {"en": "Reading detected models…", "ko": "감지된 모델 확인 중…"},
  "helperBoard.handoffNoModels": {"en": "No other detected model", "ko": "감지된 다른 모델이 없습니다"},
  "helperBoard.handoffModelsFailed": {"en": "Detected models could not be read: {0}", "ko": "감지된 모델을 읽지 못했습니다: {0}"},
  "helperBoard.handoffNone": {"en": "No running or stopped task of this agent can move", "ko": "이관할 진행 중·정지 작업이 없습니다"},
  "helperBoard.handoffs": {"en": "Handoffs", "ko": "이관 기록"},
  "helperBoard.handoffOut": {"en": "Moved out", "ko": "내보냄"},
  "helperBoard.handoffIn": {"en": "Taken over", "ko": "넘겨받음"},
  "helperBoard.handoffLine": {"en": "{0} → {1}", "ko": "{0} → {1}"},
  "helperBoard.confirmHandoff": {"en": "Move the current task of {0} (loop {1}) to a new session on {2}? The running Work run stops first; earlier records are kept.", "ko": "{0}의 현재 작업(loop {1})을 {2} 새 세션으로 이관할까요? 실행 중인 Work run은 먼저 멈추고, 이전 기록은 보존됩니다."},
  "helperBoard.otherAssignments": {"en": "Other assignments of this agent · {0}", "ko": "이 보조자의 다른 배정 · {0}건"},
  "helperBoard.identity": {"en": "Record identities", "ko": "기록 식별자"},
  "helperBoard.countAssignments": {"en": "{0} of {1} assignments", "ko": "배정 {1}건 중 {0}건"},
  "helperBoard.countWorkers": {"en": "{0} of {1} agents", "ko": "보조자 {1}명 중 {0}명"},
  "helperBoard.countTasks": {"en": "{0} of {1} tasks", "ko": "작업 {1}건 중 {0}건"},
  "helperBoard.observedRelative": {"en": "Read {0}", "ko": "{0} 조회"},
  "helperBoard.noRecords": {"en": "No task records in this project yet", "ko": "이 프로젝트에 작업 기록이 아직 없습니다"},
  "helperBoard.clearFilters": {"en": "Clear filters", "ko": "필터 지우기"},
  "helperBoard.searchPlaceholder": {"en": "Search tasks, agents and results", "ko": "작업·보조자·결과 검색"},

  "feedback.sending": {"en":"Confirming submission", "ko":"전송 확인 중"},
  "feedback.checking": {"en":"Checking execution state", "ko":"실행 상태 확인 중"},
  "feedback.queued": {"en":"Queued", "ko":"대기 중"},
  "feedback.sendFailed": { "en": "Message not sent", "ko": "메시지를 보내지 못했습니다" },
  "queue.failedCount": { "en": "{0} unsent", "ko": "보내지 못한 메시지 {0}건" },
  "queue.unknownCount": { "en": "{0} unconfirmed", "ko": "확인 필요한 메시지 {0}건" },
  "queue.unknown": { "en": "Unable to confirm delivery. Your messages are saved.", "ko": "전송 상태를 확인할 수 없습니다. 메시지는 보관되어 있습니다." },
  "queue.failed": { "en": "Messages were not sent. Retry with the original content and settings.", "ko": "메시지를 보내지 못했습니다. 원래 내용과 설정으로 다시 보낼 수 있습니다." },
  "queue.checkAgain": { "en": "Check again", "ko": "다시 확인" },
  "queue.retry": { "en": "Retry unsent messages", "ko": "다시 보내기" },
  "queue.failedShort": { "en": "Not sent", "ko": "전송 실패" },
  "queue.unknownShort": { "en": "Unconfirmed", "ko": "확인 필요" },
  "queue.waitingShort": { "en": "Queued", "ko": "대기" },
  "queue.checkingShort": { "en": "Checking", "ko": "상태 확인 중" },
  "queue.sendingShort": { "en": "Sending", "ko": "보내는 중" },
  "feedback.rejected": {"en":"Unable to confirm delivery", "ko":"전송 상태를 확인할 수 없습니다"},
  "feedback.awaiting": {"en":"Waiting for first response", "ko":"첫 응답 대기"},
  "feedback.queueBehind": {"en":"Processing previous message", "ko":"앞 메시지 처리 중"},
  "pipeline.router.running": {"en":"Routing", "ko":"분배 중"},
  "pipeline.idle": {"en":"Idle", "ko":"유휴"},
  "feedback.streaming": {"en":"Response received · Awaiting further updates", "ko":"응답 수신 · 후속 결과 대기"},
  "feedback.response": {"en":"Response received · Awaiting execution end", "ko":"응답 수신 · 실행 종료 확인 중"},
  "feedback.completed": {"en":"Execution completed", "ko":"실행 완료"},
  "feedback.failed": {"en":"Execution failed", "ko":"실행 실패"},
  "feedback.cancelled": {"en":"Execution cancelled", "ko":"실행 취소됨"},
  "feedback.ended": {"en":"Execution ended", "ko":"실행 종료"},
  "feedback.decision": {"en":"Waiting for your response", "ko":"사용자님 응답 대기"},
  "feedback.restored": {"en":"Restored to input · Ready to resend", "ko":"입력란에 복원됨 · 다시 전송 가능"},
  "feedback.removed": {"en":"Removed from the queue before it ran", "ko":"실행 전에 대기열에서 제거됨"},
  "feedback.removeLate": {"en":"Already started · It could not be removed", "ko":"이미 실행이 시작되어 제거하지 못했습니다"},
  "queue.edit": {"en":"Edit", "ko":"수정"},
  "queue.sendNow": {"en":"Send now", "ko":"지금 보내기"},
  "queue.sendingNowShort": {"en":"Sending now", "ko":"지금 보내는 중"},
  "ui.all.conversation.sessions.busy.0": {"en":"All {0} sessions of this chat are working · The message waits for the first to finish", "ko":"이 채팅의 세션 {0}개가 모두 실행 중입니다 · 먼저 끝나는 세션이 이어서 처리합니다"},
  "domainCenter.tab": {"en": "Helpers", "ko": "보조자"},
  "controlTools.label": {"en":"Screen tools", "ko":"화면 도구"},
  "shortcuts.prompt.title": {"en":"Prompt shortcuts", "ko":"프롬프트 단축어"},
  "shortcuts.prompt.add": {"en":"+ Add shortcut", "ko":"+ 단축어 추가"},
  "shortcuts.prompt.loading": {"en":"Loading shortcuts…", "ko":"단축어를 불러오는 중입니다…"},
  "shortcuts.prompt.noMatch": {"en":"No shortcut matches “{0}”. Enter sends the text as typed.", "ko":"“{0}”와 일치하는 단축어가 없습니다. Enter는 입력한 그대로 보냅니다."},
  "shortcuts.prompt.edit": {"en":"Edit", "ko":"수정"},
  "shortcuts.prompt.editNamed": {"en":"Edit shortcut {0}", "ko":"단축어 {0} 수정"},
  "shortcuts.prompt.addTitle": {"en":"New prompt shortcut", "ko":"새 프롬프트 단축어"},
  "shortcuts.prompt.editTitle": {"en":"Edit prompt shortcut", "ko":"프롬프트 단축어 수정"},
  "shortcuts.prompt.name": {"en":"Name", "ko":"이름"},
  "shortcuts.prompt.body": {"en":"Prompt", "ko":"프롬프트"},
  "shortcuts.prompt.save": {"en":"Save", "ko":"저장"},
  "shortcuts.prompt.cancel": {"en":"Cancel", "ko":"취소"},
  "shortcuts.prompt.delete": {"en":"Delete", "ko":"삭제"},
  "shortcuts.prompt.deleteConfirm": {"en":"Confirm delete", "ko":"삭제 확인"},
  "shortcuts.prompt.nameRequired": {"en":"Enter a name.", "ko":"이름을 입력하십시오."},
  "shortcuts.prompt.bodyRequired": {"en":"Enter the prompt text.", "ko":"프롬프트를 입력하십시오."},
  "shortcuts.prompt.saved.group": {"en":"Custom", "ko":"커스텀"},
  "shortcuts.prompt.filter.all": {"en":"All", "ko":"전체"},
  "shortcuts.prompt.filter.label": {"en":"Show shortcuts", "ko":"단축어 보기"},
  "shortcuts.prompt.noCustom": {"en":"No custom shortcuts yet.", "ko":"커스텀 단축어가 없습니다."},
  "shortcuts.prompt.builtin.group": {"en":"Built-in", "ko":"기본 제공"},
  "shortcuts.builtin.planning.name": {"en":"planning", "ko":"기획"},
  "shortcuts.builtin.planning.description": {"en":"Listen to and organize planning ideas", "ko":"기획 내용을 이어서 듣고 정리·조사"},
  "shortcuts.builtin.planning.body": {"en":"I will keep sharing planning ideas. Until I finish planning or switch to other work, listen in this conversation and concisely organize the intent, requirements, constraints, corrections and open points. Keep my statements separate from assumptions and research findings, and when I ask for research, investigate the topic and add the findings and sources to the plan. Do not write documents, implement or delegate unless I ask separately.", "ko":"지금부터 기획 내용을 이어서 말씀드리겠습니다. 제가 기획을 마치거나 다른 작업으로 바꿀 때까지 이 대화에서 내용을 들으며 의도·요구사항·제약·정정·미결 사항을 간결하게 정리해 주세요. 제 말과 가정·조사 결과는 구분하고, 조사를 요청하면 관련 자료와 출처를 조사해 정리에 반영해 주세요. 따로 요청하기 전에는 문서 작성·구현·위임을 하지 말아 주세요."},
  "shortcuts.builtin.interview.name": {"en":"interview", "ko":"인터뷰"},
  "shortcuts.builtin.interview.description": {"en":"Propose an interview and confirm before starting", "ko":"인터뷰 주제를 정리하고 시작 여부 확인"},
  "shortcuts.builtin.interview.body": {"en":"Analyze the current conversation and attachments, summarize the interview topic, purpose, scope and main open decisions, and before starting ask with a Yes/No choice whether to conduct it. On Yes, run the interview within the agreed scope; on No, ask what topic or scope should change. Do not ask again about what I have already answered.", "ko":"현재 대화와 첨부를 분석해 인터뷰 주제·목적·범위와 주요 미결 결정을 정리하고, 시작 전에 이 인터뷰를 진행할지 Yes/No 선택형 질문으로 확인해 주세요. Yes이면 합의한 범위에서 인터뷰를 진행하고, No이면 바꿀 주제나 범위를 물어 주세요. 이미 답한 내용은 다시 묻지 말아 주세요."},
  "shortcuts.builtin.migration.name": {"en":"document-migration", "ko":"문서-마이그레이션"},
  "shortcuts.builtin.migration.description": {"en":"Document migration to the latest document rules", "ko":"문서 마이그레이션 · 최신 문서 규칙 적용"},
  "shortcuts.builtin.migration.body": {"en":"Identify migration targets in the current conversation and attachments; if none are specified, analyze all project documents and migrate them to the latest Agent Factory plugin document rules. Confirm the rule version from the plugin's authoritative sources, preserve each document's meaning, language, provenance and authority, and apply the required synchronization. Report the rule version used, the changed documents and any unresolved conflicts.", "ko":"현재 대화와 첨부에서 마이그레이션 대상을 확인하고, 특정 대상이 없으면 프로젝트 문서 전체를 분석해 최신 Agent Factory 플러그인 문서 규칙에 맞게 마이그레이션해 주세요. 적용할 규칙 버전은 플러그인 정본에서 확인하고, 문서의 의미·언어·출처·권한을 보존하며 필요한 동기화 절차까지 적용해 주세요. 사용한 규칙 버전, 변경한 문서와 해결하지 못한 충돌을 보고해 주세요."},
  "shortcuts.builtin.lessons.name": {"en":"lessons-to-rules", "ko":"교훈-규칙화"},
  "shortcuts.builtin.lessons.description": {"en":"Lessons learned to rules", "ko":"교훈 수집 및 규칙화"},
  "shortcuts.builtin.lessons.body": {"en":"Collect lessons from the current conversation, work results and existing records with their evidence and sources, and turn supported, reusable lessons into rules with scope and conditions. Keep observations and hypotheses separate from established lessons and consolidate with existing rules without duplicates. Ask instead of silently resolving conflicts with existing rules, and report the collected lessons and rule changes.", "ko":"현재 대화와 작업 결과, 기존 기록에서 교훈을 근거·출처와 함께 수집하고, 근거가 있고 재사용할 수 있는 교훈을 적용 범위와 조건이 있는 규칙으로 만들어 주세요. 관찰·가설은 확정된 교훈과 구분하고 기존 규칙과 중복 없이 통합해 주세요. 기존 규칙과 충돌하는 내용은 임의로 정하지 말고 확인해 주시며, 수집한 교훈과 규칙 변경을 보고해 주세요."},
  "shortcuts.builtin.contract.name": {"en":"contract", "ko":"계약"},
  "shortcuts.builtin.contract.description": {"en":"Create a work contract from this conversation", "ko":"현재 대화로 작업 계약 작성"},
  "shortcuts.builtin.contract.body": {"en":"Create a work contract from the current conversation and attachments, or update the existing one. Following the work contract rules, define the contract ID and version, task IDs, scope, constraints, completion criteria and file operations, save it as a project document and link it. If context is missing, start with the questions needed. This request covers preparing the contract only; do not implement or delegate.", "ko":"현재 대화와 첨부를 바탕으로 작업 계약을 만들거나 기존 계약을 갱신해 주세요. 작업 계약 규칙에 따라 계약 ID·버전, 작업 ID, 범위, 제약, 완료 기준과 파일 작업을 정하고 프로젝트 문서로 저장한 뒤 링크해 주세요. 문맥이 부족하면 필요한 질문부터 시작해 주세요. 이 요청은 계약 준비까지이며 구현이나 위임은 하지 말아 주세요."},
  "shortcuts.builtin.work.name": {"en":"work", "ko":"작업"},
  "shortcuts.builtin.work.description": {"en":"Do the work and report own checks", "ko":"작업 수행 후 자체 검사 보고"},
  "shortcuts.builtin.work.body": {"en":"Implement this request and report the results of your own checks. If this conversation has a work contract, follow its task scope; if the target contract is ambiguous, ask first.", "ko":"이 요청을 구현하고 자체 검사 결과를 보고해 주세요. 현재 대화에 작업 계약이 있으면 그 계약의 작업 범위대로 진행하고, 대상 계약이 모호하면 먼저 확인해 주세요."},
  "shortcuts.builtin.workVerification.name": {"en":"work-verification", "ko":"작업-검증"},
  "shortcuts.builtin.workVerification.description": {"en":"Do the work, then a separate Verification", "ko":"작업 수행 후 별도 검증까지 진행"},
  "shortcuts.builtin.workVerification.body": {"en":"Implement this request, then have it separately verified once implementation is done. If Verification finds problems, fix them and verify again. If this conversation has a work contract, follow its task scope; if the target contract is ambiguous, ask first.", "ko":"이 요청을 구현하고, 구현이 끝나면 별도 검증까지 진행해 주세요. 검증에서 문제가 나오면 고친 뒤 다시 검증해 주세요. 현재 대화에 작업 계약이 있으면 그 계약의 작업 범위대로 진행하고, 대상 계약이 모호하면 먼저 확인해 주세요."},
  "shortcuts.builtin.pipeline.name": {"en":"deployment-pipeline", "ko":"배포-파이프라인"},
  "shortcuts.builtin.pipeline.description": {"en":"Create a deployment pipeline · GitHub Actions", "ko":"배포 파이프라인 생성 · GitHub Actions"},
  "shortcuts.builtin.pipeline.body": {"en":"Create a GitHub Actions deployment pipeline (workflow_dispatch) for this project that can be started from the Git menu, or extend the existing release workflow. Automate the repository's actual build, test, packaging and release process, include a version input that releases the next patch version when left empty, run checks before any commit, tag or publication, and prevent concurrent deployments. Use the github-actions[bot] identity for bot commits without AI co-author trailers, and reference secrets by name only. Do not run a deployment unless I ask separately, and report the workflow path, inputs, steps and the secrets and permissions I need to configure.", "ko":"이 프로젝트에 Git 메뉴에서 실행할 수 있는 GitHub Actions 배포 파이프라인(workflow_dispatch)을 만들거나 기존 배포 workflow를 확장해 주세요. 저장소의 실제 빌드·테스트·패키징·릴리스 절차를 자동화하고, 비워 두면 다음 패치 버전으로 배포하는 버전 입력을 두며, 커밋·태그·게시 전에 검사를 실행하고 동시 배포를 막아 주세요. 봇 커밋은 github-actions[bot]으로 하고 AI 공동 작성자 표기를 넣지 말며, 비밀값은 이름으로만 참조해 주세요. 따로 요청하기 전에는 배포를 실행하지 말고, workflow 경로·입력·단계와 필요한 비밀값·권한 설정을 보고해 주세요."},
  "shortcuts.builtin.testing.name": {"en": "test", "ko": "테스트"},
  "shortcuts.builtin.testing.description": {"en": "Set up the environment, exercise features and prepare direct review", "ko": "환경 구성부터 실제 기능 검증·직접 검토 준비까지"},
  "shortcuts.builtin.testing.body": {"en": "Configure a test environment for this project and verify its main features by actually using them. Consult the Agent Factory testing tool catalog, detect and install required dependencies, then save and start an environment appropriate to the project. Define feature steps and expected results from requirements, execute each feature in the real app, and inspect both the screen and persisted results. Keep execution evidence and report passed, failed and unverified cases separately. Passing generated tests alone does not complete feature verification. Finally, prepare the same session for my direct review and explain how to access it; do not decide my review outcome for me.", "ko": "이 프로젝트의 테스트 환경을 구성하고 주요 기능을 실제로 실행해 검증해 주세요. Agent Factory 테스트 도구 카탈로그를 확인하고, 필요한 의존성을 감지·설치한 뒤 프로젝트에 맞는 환경을 저장하고 시작해 주세요. 요구사항을 기준으로 기능별 실행 절차와 기대 결과를 정하고, 실제 앱에서 기능을 하나씩 실행해 화면과 저장 결과를 확인해 주세요. 실행 기록과 증거를 남기고 통과·실패·미확인을 구분해 보고해 주세요. 테스트 코드 통과만으로 기능 검증을 완료하지 마세요. 마지막에는 사용자님께서 같은 세션을 직접 검토할 수 있도록 준비하고 접근 방법을 안내해 주세요. 사용자님 검토 결과는 대신 판정하지 마세요."},
  "shortcuts.builtin.goal.name": {"en":"goal", "ko":"목표"},
  "shortcuts.builtin.goal.description": {"en":"Keep going until the completion criteria are met", "ko":"완료 기준을 충족할 때까지 계속 진행"},
  "shortcuts.builtin.goal.body": {"en":"Treat this request as a goal and keep working until its completion criteria are met. If the goal or completion criteria are unclear, ask before starting.", "ko":"이 요청을 목표로 삼아 완료 기준을 충족할 때까지 계속 진행해 주세요. 목표나 완료 기준이 분명하지 않으면 시작 전에 확인해 주세요."},
  "queue.remove": {"en":"Remove", "ko":"제거"},
  "queue.edit.named": {"en":"Edit queued message: {0}", "ko":"대기 메시지 수정: {0}"},
  "queue.sendNow.named": {"en":"Send queued message now: {0}", "ko":"대기 메시지 지금 보내기: {0}"},
  "queue.remove.named": {"en":"Remove queued message: {0}", "ko":"대기 메시지 제거: {0}"},
  "queue.item.actions": {"en":"Queued message actions: {0}", "ko":"대기 메시지 작업: {0}"},
  "session.migrate.done": {"en": "This conversation moved from {1} to {2}; the new session reads its {3} recorded turns first.", "ko": "이 대화를 {1}에서 {2}(으)로 옮겼습니다. 새 세션이 기록된 대화 {3}턴을 먼저 읽습니다."},
  "session.migrate.done.owner": {"en": "{0} moved from {1} to {2}; the new session reads its {3} recorded turns first.", "ko": "{0} 담당자를 {1}에서 {2}(으)로 옮겼습니다. 새 세션이 기록된 대화 {3}턴을 먼저 읽습니다."},
  "session.migrate.later": {"en": "The conversation moves to the new provider when the current turn ends.", "ko": "지금 턴이 끝나면 새 공급자로 대화를 옮깁니다."},
  "session.migrate.failed": {"en": "Could not move the conversation: {0}", "ko": "대화를 옮기지 못했습니다: {0}"},
  "session.migrate.unavailable": {"en": "This runtime cannot move a conversation to another provider", "ko": "이 런타임은 대화를 다른 공급자로 옮길 수 없습니다"},
  "queue.restoreDraft": {"en":"Restore to composer", "ko":"입력창으로 복원"},
  "queue.restoreDraft.named": {"en":"Restore to composer: {0}", "ko":"입력창으로 복원: {0}"},
  "queue.dismiss": {"en":"Remove from list", "ko":"목록에서 제거"},
  "queue.dismiss.named": {"en":"Remove from list: {0}", "ko":"목록에서 제거: {0}"},
  "queue.sentAt": {"en":"Sent {0}", "ko":"{0} 보냄"},
  "queue.reason.no-record": {"en":"No send record in this window", "ko":"이 창에 전송 기록 없음"},
  "queue.reason.not-found": {"en":"Not found in the run records", "ko":"실행 기록에서 찾지 못함"},
  "queue.reason.lookup-failed": {"en":"Could not read the run records", "ko":"실행 기록을 조회하지 못함"},
  "queue.reason.other-session": {"en":"Sent from another session of this chat", "ko":"이 채팅의 다른 세션에서 보낸 메시지"},
  "queue.reason.unknown": {"en":"Reason not recorded", "ko":"확인하지 못한 이유가 기록되지 않음"},
  "feedback.history.waiting": {"en":"Waiting for history response", "ko":"이력 응답 대기"},
  "feedback.history.received": {"en":"Applied {0} history entries", "ko":"이력 {0}개 반영됨"},
  "feedback.history.unchanged": {"en":"No new messages to apply", "ko":"새로 반영할 메시지가 없습니다"},
  "feedback.history.retry": {"en":"Retry loading", "ko":"불러오기 재시도"},
  "ui.shortcuts.none": {"en": "Disabled", "ko": "사용 안 함"},
  "ui.shortcuts.reset": {"en": "Restore default shortcuts", "ko": "단축키 기본값 복원"},
  "ui.shortcuts.change": {"en": "Change", "ko": "변경"},
  "ui.shortcuts.change.named": {"en": "Change shortcut: {0}", "ko": "단축키 변경: {0}"},
  "ui.shortcuts.clear": {"en": "Clear", "ko": "해제"},
  "ui.shortcuts.clear.named": {"en": "Clear shortcut: {0}", "ko": "단축키 해제: {0}"},
  "ui.shortcuts.confirm": {"en": "Confirm", "ko": "확정"},
  "ui.shortcuts.cancel": {"en": "Cancel", "ko": "취소"},
  "ui.shortcuts.recording": {"en": "Press keys…", "ko": "키 입력 대기…"},
  "ui.shortcuts.recording.hint": {"en": "Press the new shortcut. {0} cancels.", "ko": "새 단축키를 눌러 주세요. {0}(으)로 취소합니다."},
  "ui.shortcuts.recording.plain": {"en": "Press the new shortcut.", "ko": "새 단축키를 눌러 주세요."},
  "ui.shortcuts.pending": {"en": "Confirm to use {0}.", "ko": "확정하면 {0}(으)로 지정됩니다."},
  "ui.shortcuts.conflict.named": {"en": "Already assigned to {0}. Press another shortcut.", "ko": "{0}에 이미 지정된 단축키입니다. 다른 키를 눌러 주세요."},
  "ui.shortcuts.needs.modifier": {"en": "Combine with Ctrl/⌘ or Alt, or use F1–F12.", "ko": "Ctrl/⌘ 또는 Alt와 함께 누르거나 F1–F12 키를 사용해 주세요."},
  "ui.shortcuts.focus.next": {"en": "Move to the next control", "ko": "다음 컨트롤로 이동"},
  "ui.shortcuts.focus.previous": {"en": "Move to the previous control", "ko": "이전 컨트롤로 이동"},
  "ui.shortcuts.tab.previous": {"en": "Previous settings tab", "ko": "이전 설정 탭"},
  "ui.shortcuts.tab.next": {"en": "Next settings tab", "ko": "다음 설정 탭"},
  "ui.shortcuts.tab.first": {"en": "First settings tab", "ko": "첫 설정 탭"},
  "ui.shortcuts.tab.last": {"en": "Last settings tab", "ko": "마지막 설정 탭"},
  "ui.shortcuts.group.composer": {"en": "Message input", "ko": "입력창"},
  "ui.shortcuts.group.history": {"en": "Lists and history", "ko": "목록·내역"},
  "ui.shortcuts.group.basic": {"en": "Basic controls", "ko": "기본 조작"},
  "ui.shortcuts.bot.menu": {"en": "Open or close {0} menu", "ko": "{0} 메뉴 열기·닫기"},
  "ui.global.agent.settings.tab": {"en": "Agents", "ko": "에이전트"},
  "preset.builtin.readonly": {"en": "Built-in sets cannot be changed or deleted. Duplicate the set to customize it.", "ko": "기본 제공 세트는 수정하거나 삭제할 수 없습니다. 복제하여 커스텀 세트를 만들어 주세요."},
  "preset.chat": {"en": "Chat", "ko": "채팅"},
  "preset.project.default": {"en": "Default", "ko": "Default"},
  "preset.make.default": {"en": "Use as project default", "ko": "프로젝트 기본으로 지정"},
  "preset.scope.retired": {"en": "Manage agent settings through sets in Settings.", "ko": "설정 화면에서 세트를 편집해 주세요."},
  "preset.unconfigured": {"en": "Not configured", "ko": "미설정"},
  "ui.settings.scope": {"en": "Scope", "ko": "설정 범위"},
  "ui.chat.scope": {"en": "This chat", "ko": "이 채팅"},
  "ui.project.defaults": {"en": "Project", "ko": "프로젝트"},

  "sudo.title": {"en":"Administrator access requested for this command", "ko":"이 명령에 관리자 권한이 필요합니다"},
  "sudo.password": {"en":"Administrator password", "ko":"관리자 비밀번호"},
  "sudo.context": {"en":"Working directory: {0} · Requested by {1} ({2}). Check the command before entering your password.", "ko":"작업 디렉터리: {0} · 요청: {1} ({2}). 비밀번호를 입력하기 전에 명령을 확인하세요."},
  "sudo.run": {"en":"Authenticate and run", "ko":"인증 후 실행"},
  "sudo.cancel": {"en":"Cancel", "ko":"취소"},
  "sudo.encrypting": {"en":"Protecting password…", "ko":"비밀번호 보호 중…"},
  "sudo.running": {"en":"Running command…", "ko":"명령 실행 중…"},
  "sudo.encryption.failed": {"en":"Could not protect password. Try again.", "ko":"비밀번호를 보호하지 못했습니다. 다시 시도해 주세요."},
  "ui.claude.only.requires.installed.plugin": {"en": "Codex CLI was not found, so Agent Factory is running with Claude only, using the runtime from the Claude Code plugin: {0} Check the Claude Code plugin installation or set agentFactory.mainChat.runtimeExecPath, then retry.", "ko": "Codex CLI를 찾지 못해 Claude 전용으로 실행하며, Claude Code 플러그인의 런타임을 사용합니다: {0} Claude Code 플러그인 설치를 확인하거나 agentFactory.mainChat.runtimeExecPath를 설정한 뒤 다시 시도하세요."},
  "claude.plugin.list": {"en": "List Claude Code plugins", "ko": "Claude Code 플러그인 목록 조회"},
  "claude.plugin.marketplace.list": {"en": "List Claude Code marketplaces", "ko": "Claude Code 마켓플레이스 목록 조회"},
  "claude.plugin.marketplace.add": {"en": "Register the Agent Factory Claude Code marketplace", "ko": "Agent Factory Claude Code 마켓플레이스 등록"},
  "claude.plugin.marketplace.update": {"en": "Refresh the Agent Factory Claude Code marketplace", "ko": "Agent Factory Claude Code 마켓플레이스 갱신"},
  "claude.plugin.install": {"en": "Install the Agent Factory Claude Code plugin", "ko": "Agent Factory Claude Code 플러그인 설치"},
  "claude.plugin.command.failed": {"en": "{0} failed: {1}", "ko": "{0}에 실패했습니다: {1}"},
  "claude.plugin.invalid.output": {"en": "Claude Code returned unexpected output: {0}", "ko": "Claude Code가 예상과 다른 출력을 반환했습니다: {0}"},
  "claude.plugin.version.unavailable": {"en": "The Agent Factory Claude Code marketplace does not offer plugin version {0} (available: {1}).", "ko": "Agent Factory Claude Code 마켓플레이스에 플러그인 {0} 버전이 없습니다(제공 버전: {1})."},
  "claude.plugin.unconfirmed": {"en": "Could not confirm the Agent Factory Claude Code plugin {0} after installation.", "ko": "설치 후 Agent Factory Claude Code 플러그인 {0}을 확인하지 못했습니다."},
  "claude.plugin.marketplace.conflict": {"en": "A Claude Code marketplace named agent-factory points to a different source. Remove it or point it at {0}, then retry. Nothing was overwritten.", "ko": "agent-factory라는 이름의 Claude Code 마켓플레이스가 다른 소스를 가리킵니다. 제거하거나 {0}으로 바꾼 뒤 다시 시도하세요. 기존 설정은 덮어쓰지 않았습니다."},
  "antigravity.plugin.command.failed": {"en": "Installing the Agent Factory Antigravity plugin failed: {0}", "ko": "Agent Factory Antigravity 플러그인 설치에 실패했습니다: {0}"},
  "antigravity.plugin.version.unavailable": {"en": "The Agent Factory Antigravity plugin repository does not offer version {0} (installed: {1}).", "ko": "Agent Factory Antigravity 플러그인 저장소에 {0} 버전이 없습니다(설치된 버전: {1})."},
  "antigravity.plugin.warning": {"en": "The Agent Factory Antigravity plugin could not be installed or updated; other features are unaffected. {0}", "ko": "Agent Factory Antigravity 플러그인을 설치하거나 업데이트하지 못했습니다. 다른 기능에는 영향이 없습니다. {0}"},
  "claude.plugin.warning": {"en": "The Agent Factory Claude Code plugin could not be installed or updated; Codex features are unaffected. {0}", "ko": "Agent Factory Claude Code 플러그인을 설치하거나 갱신하지 못했습니다. Codex 기능에는 영향이 없습니다. {0}"},
  "sudo.unavailable": {"en":"Administrator command handoff is unavailable: {0}", "ko":"관리자 명령 전달을 사용할 수 없습니다: {0}"},
  "permission.mode.label": {"en":"Permission mode", "ko":"권한 모드"},
  "permission.mode.button": {"en":"Permission mode: {0} (Shift+Tab to switch)", "ko":"권한 모드: {0} (Shift+Tab으로 전환)"},
  "permission.mode.default": {"en":"Ask before edits", "ko":"매번 묻기"},
  "permission.mode.acceptEdits": {"en":"Edit automatically", "ko":"편집 자동 허용"},
  "permission.mode.plan": {"en":"Plan mode", "ko":"계획"},
  "permission.mode.auto": {"en":"Auto", "ko":"자동"},
  "permission.mode.bypassPermissions": {"en":"Bypass permissions", "ko":"전체 허용"},
  "permission.mode.default.tip": {"en":"Asks before file edits, commands and network requests. Reading is not asked.", "ko":"파일 편집·명령 실행·네트워크 요청 전에 묻습니다. 읽기는 묻지 않습니다."},
  "permission.mode.acceptEdits.tip": {"en":"Allows file edits in the workspace; other commands and network requests are asked.", "ko":"작업 폴더 안의 파일 편집은 자동으로 허용하고, 그 밖의 명령·네트워크 요청은 묻습니다."},
  "permission.mode.plan.tip": {"en":"Investigates read-only, then presents a plan and asks how to proceed.", "ko":"읽기 전용으로 조사한 뒤 계획을 보이고 진행 방식을 묻습니다."},
  "permission.mode.auto.tip": {"en":"Runs without routine checks; the provider's reviewer judges risky requests.", "ko":"일상적인 확인 없이 실행하고, 위험한 요청은 공급자의 검토기가 판단합니다."},
  "permission.mode.bypassPermissions.tip": {"en":"Runs every tool without asking.", "ko":"확인 없이 모든 도구를 실행합니다."},
  "permission.mode.unsupported": {"en":"This provider does not support the selected permission mode.", "ko":"이 공급자는 선택한 권한 모드를 지원하지 않습니다."},
  "permission.reason.default": {"en":"This provider's run cannot return a tool approval to the chat, so it cannot ask per tool.", "ko":"이 공급자의 실행 경로는 도구 승인을 채팅으로 돌려받을 수 없어 도구마다 물을 수 없습니다."},
  "permission.reason.prompts": {"en":"This provider's run cannot return a tool approval to the chat.", "ko":"이 공급자의 실행 경로는 도구 승인을 채팅으로 돌려받을 수 없습니다."},
  "permission.reason.alwaysAllow": {"en":"This provider cannot keep an allow rule for the session.", "ko":"이 공급자는 세션 동안의 허용 규칙을 유지할 수 없습니다."},
  "permission.reason.planDefault": {"en":"This provider cannot ask per edit, so approving edits one by one is unavailable.", "ko":"이 공급자는 편집마다 물을 수 없어 하나씩 승인하며 진행할 수 없습니다."},
  "permission.reason.unsupported": {"en":"This provider does not support it.", "ko":"이 공급자는 지원하지 않습니다."},
  "permission.reason.questions": {"en":"This provider cannot return an answer to a running run, so its questions are answered with your next message.", "ko":"이 공급자는 실행 중인 작업에 답을 돌려줄 수 없어 질문에는 다음 메시지로 답합니다."},
  "questions.title": {"en":"Question from the run", "ko":"실행 중 질문"},
  "questions.helper": {"en":"Question from {0}", "ko":"{0}의 질문"},
  "questions.skipped": {"en":"Skipped", "ko":"건너뜀"},
  "questions.closed": {"en":"Closed without an answer", "ko":"답 없이 닫힘"},
  "todos.title": {"en":"Tasks {0}/{1}", "ko":"할 일 {0}/{1}"},
  "todos.status.pending": {"en":"Pending", "ko":"대기"},
  "todos.status.in_progress": {"en":"In progress", "ko":"진행 중"},
  "todos.status.completed": {"en":"Completed", "ko":"완료"},
  "changes.open.tip": {"en":"Open the run's before and after diff", "ko":"실행 전후 diff 열기"},
  "changes.open.label": {"en":"Open the diff of {0}", "ko":"{0}의 diff 열기"},
  "changes.binary.short": {"en":"binary", "ko":"바이너리"},
  "changes.binary": {"en":"(Binary file: no text diff)", "ko":"(바이너리 파일: 텍스트 diff 없음)"},
  "changes.unavailable": {"en":"This run's before and after files cannot be read.", "ko":"이 실행의 전후 파일을 읽을 수 없습니다."},
  "changes.unsupported": {"en":"This Agent Factory runtime cannot read a run's changes.", "ko":"이 Agent Factory 런타임은 실행의 변경을 읽을 수 없습니다."},
  "changes.reason.missing": {"en":"This run has no file checkpoint: it started before checkpoints were kept or outside a Git repository.", "ko":"이 실행에는 파일 체크포인트가 없습니다. 체크포인트 저장 전에 시작했거나 Git 저장소 밖에서 실행되었습니다."},
  "changes.reason.native": {"en":"This run's files were kept only by the provider's own checkpoint, which cannot be read as a diff.", "ko":"이 실행의 파일은 공급자 자체 체크포인트에만 있어 diff로 읽을 수 없습니다."},
  "changes.reason.failed": {"en":"This run's file checkpoint could not be stored.", "ko":"이 실행의 파일 체크포인트를 저장하지 못했습니다."},
  "changes.diff.title": {"en":"{0} (before ↔ after run)", "ko":"{0} (실행 전 ↔ 후)"},
  "changes.open.failed": {"en":"Could not open the diff of {0}: {1}", "ko":"{0}의 diff를 열지 못했습니다: {1}"},
  "changes.review.unsupported": {"en":"This Agent Factory runtime cannot accept or revert a run's changes.", "ko":"이 Agent Factory 런타임은 실행의 변경을 수락하거나 되돌릴 수 없습니다."},
  "changes.review.accepted": {"en":"accepted", "ko":"수락함"},
  "changes.review.reverted": {"en":"reverted", "ko":"되돌림"},
  "changes.review.running": {"en":"Review after the run ends", "ko":"실행이 끝난 뒤 검토할 수 있음"},
  "changes.review.running.tip": {"en":"The run is still changing files; accept or revert once it ends.", "ko":"실행이 아직 파일을 바꾸는 중입니다. 끝난 뒤 수락하거나 되돌릴 수 있습니다."},
  "changes.review.decided.tip": {"en":"Recorded with the run.", "ko":"실행 기록에 남았습니다."},
  "changes.review.hunks.tip": {"en":"{0} of this file's hunks were already decided in the run's diff.", "ko":"이 파일의 덩어리 {0}개는 실행 diff에서 이미 결정했습니다."},
  "changes.review.file.accept": {"en":"✓ Accept file", "ko":"✓ 파일 수락"},
  "changes.review.file.revert": {"en":"↶ Revert file", "ko":"↶ 파일 되돌리기"},
  "changes.review.hunk.accept": {"en":"✓ Accept", "ko":"✓ 수락"},
  "changes.review.hunk.revert": {"en":"↶ Revert", "ko":"↶ 되돌리기"},
  "changes.review.accept.tip": {"en":"Keep this run's change; the file stays as it is.", "ko":"이 실행의 변경을 그대로 둡니다."},
  "changes.review.revert.tip": {"en":"Take back only this run's change. If a later edit overlaps it, nothing is written and the conflict opens.", "ko":"이 실행이 만든 변경만 되돌립니다. 그 뒤의 수정과 겹치면 아무것도 쓰지 않고 충돌을 엽니다."},
  "changes.review.accept.label": {"en":"Accept the run's change to {0}", "ko":"{0}의 변경 수락"},
  "changes.review.revert.label": {"en":"Revert the run's change to {0}", "ko":"{0}의 변경 되돌리기"},
  "changes.review.conflict.title": {"en":"{0} (current ↔ reverted, conflicts)", "ko":"{0} (현재 ↔ 되돌린 결과, 충돌)"},
  "changes.review.conflict": {"en":"{0} changed after the run in the same lines, so nothing was reverted. The conflict is open beside the current file.", "ko":"{0}는 실행 뒤 같은 줄이 다시 바뀌어 되돌리지 않았습니다. 현재 파일 옆에 충돌을 열었습니다."},
  "changes.review.failed": {"en":"Could not review {0}: {1}", "ko":"{0}를 검토하지 못했습니다: {1}"},
  "helper.workspace.unsupported": {"en":"This Agent Factory runtime cannot merge or discard a helper's worktree.", "ko":"이 Agent Factory 런타임은 보조자 작업 공간을 합치거나 버릴 수 없습니다."},
  "helper.workspace.label": {"en":"Worktree", "ko":"작업 공간"},
  "helper.workspace.tip": {"en":"This helper worked in its own Git worktree. Merge brings its changes into the target branch; a conflict stops with its files listed — resolve them in the worktree (git add) and merge again, or discard. Discard removes the worktree and its branch.", "ko":"이 보조자는 자기 Git 작업 공간(worktree)에서 일했습니다. 합치기는 변경을 대상 브랜치에 넣습니다. 충돌하면 파일을 보여 주고 멈춥니다. 작업 공간에서 해결(git add)한 뒤 다시 합치거나 버리세요. 버리기는 작업 공간과 그 브랜치를 지웁니다."},
  "helper.workspace.tip.label": {"en":"About the helper's worktree", "ko":"보조자 작업 공간 설명"},
  "helper.workspace.pending": {"en":"waiting for merge", "ko":"합치기 대기"},
  "helper.workspace.conflict": {"en":"conflict", "ko":"충돌"},
  "helper.workspace.failed": {"en":"not merged", "ko":"합치지 못함"},
  "helper.workspace.merged": {"en":"merged", "ko":"합침"},
  "helper.workspace.discarded": {"en":"discarded", "ko":"버림"},
  "helper.workspace.empty": {"en":"no changes, removed", "ko":"변경 없음, 정리됨"},
  "helper.workspace.merge": {"en":"Merge", "ko":"합치기"},
  "helper.workspace.discard": {"en":"Discard", "ko":"버리기"},
  "helper.workspace.merge.tip": {"en":"Bring the helper's changes into the target branch", "ko":"보조자의 변경을 대상 브랜치에 합칩니다"},
  "helper.workspace.discard.tip": {"en":"Remove the helper's worktree and its branch", "ko":"보조자 작업 공간과 그 브랜치를 지웁니다"},
  "helper.workspace.merge.running": {"en":"merging…", "ko":"합치는 중…"},
  "helper.workspace.discard.running": {"en":"discarding…", "ko":"버리는 중…"},
  "helper.workspace.discard.confirm": {"en":"Discard the helper's worktree? Its branch and every change in it are deleted.", "ko":"보조자 작업 공간을 버릴까요? 그 브랜치와 안의 변경이 모두 지워집니다."},
  "permission.request.edit": {"en":"Allow this file edit?", "ko":"파일 편집을 허용할까요?"},
  "permission.request.command": {"en":"Allow this command?", "ko":"이 명령을 실행할까요?"},
  "permission.request.network": {"en":"Allow this network request?", "ko":"이 네트워크 요청을 허용할까요?"},
  "permission.request.tool": {"en":"Allow this tool?", "ko":"이 도구를 사용할까요?"},
  "permission.plan.title": {"en":"Plan ready for review", "ko":"계획 검토"},
  "permission.plan.feedback": {"en":"What to change in the plan (for Keep planning)", "ko":"계획에서 바꿀 점(계속 계획 시)"},
  "permission.decision.label": {"en":"Decision:", "ko":"결정:"},
  "permission.decision.allow": {"en":"Allow", "ko":"허용"},
  "permission.decision.deny": {"en":"Deny", "ko":"거부"},
  "permission.decision.always": {"en":"Always allow this session", "ko":"이번 세션 동안 항상 허용"},
  "permission.decision.acceptEdits": {"en":"Yes, auto-accept edits", "ko":"편집 자동 허용으로 진행"},
  "permission.decision.default": {"en":"Yes, manually approve edits", "ko":"하나씩 승인하며 진행"},
  "permission.decision.keepPlanning": {"en":"No, keep planning", "ko":"계속 계획"},
  "permission.resolved.allow": {"en":"Allowed", "ko":"허용함"},
  "permission.resolved.deny": {"en":"Denied", "ko":"거부함"},
  "permission.resolved.always": {"en":"Always allowed this session", "ko":"이번 세션 동안 항상 허용함"},
  "permission.resolved.acceptEdits": {"en":"Proceeded with edits auto-accepted", "ko":"편집 자동 허용으로 진행함"},
  "permission.resolved.default": {"en":"Proceeded approving edits one by one", "ko":"하나씩 승인하며 진행함"},
  "permission.resolved.keepPlanning": {"en":"Kept planning", "ko":"계속 계획함"},
  "permission.resolved.cancelled": {"en":"Closed because the run was cancelled", "ko":"실행이 취소되어 닫힘"},
  "permission.resolved.closed": {"en":"Closed", "ko":"닫힘"},
  "permission.resolved.rule": {"en":"Allowed by this session's rule", "ko":"이번 세션의 허용 규칙으로 허용됨"},
  "permission.respond.failed": {"en":"Could not send the decision: {0}", "ko":"결정을 전달하지 못했습니다: {0}"},
  "permission.respond.foreign": {"en":"This request does not belong to this chat or its helpers.", "ko":"이 요청은 이 채팅이나 그 보조자의 요청이 아닙니다."},
  "ui.hero.tagline": {"en":"Conduct your agents to reach your goals.", "ko":"에이전트를 지휘하여 목표를 달성하세요"},
  "ui.hero.tagline.performer": {"en":"One agent, focused on this conversation.", "ko":"한 에이전트가 이 대화에만 집중합니다."},
  "ui.hero.flow.performer": {"en":"Request → Helper → Result", "ko":"요청 → 보조자 → 결과"},
  "ui.hero.request": {"en":"Request", "ko":"요청"},
  "ui.hero.result": {"en":"Result", "ko":"결과"},
  "ui.hero.art.performer": {"en":"A single circle framed by softly glowing orbits", "ko":"은은하게 빛나는 궤도 중심의 원 하나"},
  "ui.performer.chat": {"en":"Helper chat", "ko":"보조자 채팅"},
  "ui.direct.chat": {"en": "Owner chat", "ko": "담당자 채팅"},
  "ui.hero.flow.direct": {"en": "Request → Owner → Result", "ko": "요청 → 담당자 → 결과"},
  "ui.hero.art.direct": {"en":"A single circle framed by softly glowing orbits", "ko":"은은하게 빛나는 궤도 중심의 원 하나"},
  "ui.clearing.conversation": {"en":"Clearing conversation…", "ko":"대화를 초기화하고 있습니다…"},
  "attachment.convert.heading": {"en":"Convert image", "ko":"이미지 형식 변환"},
  "attachment.convert.source": {"en":"Original file", "ko":"원본 파일"},
  "attachment.convert.destination": {"en":"Save location", "ko":"저장 위치"},
  "attachment.convert.preserved": {"en":"Your original is preserved", "ko":"원본 파일은 그대로 보존됩니다"},
  "attachment.convert.loss.short": {"en":"Animation and metadata are removed. JPG fills transparent areas with white. JPG/WebP may lose quality.", "ko":"애니메이션·메타데이터는 제외됩니다. JPG는 투명 영역을 흰색으로 채우며, JPG·WebP는 화질이 달라질 수 있습니다."},
  "attachment.convert.close": {"en":"Close", "ko":"닫기"},
  "attachment.convert.format": {"en":"Output format", "ko":"변환할 형식"},
  "attachment.convert.busy": {"en":"Converting and saving…", "ko":"변환 및 저장 중…"},
  "attachment.convert.proceed": {"en":"Convert", "ko":"변환"},
  "attachment.convert.failed": {"en":"Could not convert this image. The original is unchanged.", "ko":"이미지를 변환하지 못했습니다. 원본은 그대로 보존됩니다."},
  "attachment.convert.workspace": {"en":"Open a project folder to save converted files.", "ko":"변환 파일을 저장할 프로젝트 폴더를 열어 주세요."},
  "attachment.convert.reveal": {"en":"Show in Explorer", "ko":"탐색기에서 보기"},
  "worktree.status.home": {"en": "Home", "ko": "홈"},
  "worktree.status.tree": {"en": "Tree", "ko": "트리"},
  "worktree.create": {"en": "Create worktree", "ko": "워크트리 생성"},
  "worktree.merge": {"en": "Merge and return", "ko": "병합 후 복귀"},
  "worktree.refresh": {"en": "Refresh", "ko": "새로고침"},
  "deploy.token.setup": {"en": "Set up token: {0}", "ko": "토큰 설정: {0}"},
  "deploy.token.setup.title": {"en": "Store the signed-in GitHub CLI token as the {0} repository secret", "ko": "로그인된 GitHub CLI 토큰을 저장소 시크릿 {0}(으)로 등록"},
  "deploy.token.saved": {"en": "Saved {0} to {1}.", "ko": "{1}에 {0}을(를) 등록했습니다."},
  "deploy.token.signin": {"en": "Sign in to GitHub in the browser from the terminal, then choose Set up token: {0} again.", "ko": "터미널에서 안내하는 대로 브라우저로 GitHub에 로그인한 뒤, 토큰 설정: {0}을(를) 다시 눌러 주세요."},
  "deploy.title": {"en": "GitHub deploy", "ko": "GitHub 배포"},
  "deploy.refresh": {"en": "Refresh deployment pipelines", "ko": "배포 파이프라인 새로고침"},
  "deploy.detecting": {"en": "Looking for deployment pipelines…", "ko": "배포 파이프라인을 찾는 중…"},
  "deploy.workflow": {"en": "Deploy: {0}", "ko": "배포: {0}"},
  "deploy.run.link": {"en": "{0} · {1} · Open run", "ko": "{0} · {1} · 실행 열기"},
  "deploy.state.running": {"en": "Running ({0})", "ko": "진행 중({0})"},
  "deploy.state.success": {"en": "Succeeded", "ko": "성공"},
  "deploy.state.failed": {"en": "Failed ({0})", "ko": "실패({0})"},
  "deploy.dialog.title": {"en": "Deploy to GitHub", "ko": "GitHub에 배포"},
  "deploy.target": {"en": "{0} · {1} branch · {2}", "ko": "{0} · {1} 브랜치 · {2}"},
  "deploy.confirm": {"en": "Deploy", "ko": "배포 실행"},
  "deploy.review.note": {"en": "Deploy starts this GitHub Actions workflow with the values above. It may commit, push and publish.", "ko": "배포 실행을 누르면 위 값으로 GitHub Actions 워크플로를 시작합니다. 커밋·푸시·게시가 일어날 수 있습니다."},
  "deploy.required": {"en": "Enter {0}.", "ko": "{0}을(를) 입력해 주세요."},
  "deploy.invalid.version": {"en": "{0} must be a version such as 1.2.3.", "ko": "{0}은(는) 1.2.3 형식의 버전이어야 합니다."},
  "deploy.no.project": {"en": "Open a project folder to deploy.", "ko": "배포하려면 프로젝트 폴더를 열어 주세요."},
  "deploy.gh.missing": {"en": "Install GitHub CLI (gh) and sign in to deploy.", "ko": "배포하려면 GitHub CLI(gh)를 설치하고 로그인해 주세요."},
  "deploy.not.github": {"en": "This project is not a GitHub repository, or gh is not signed in.", "ko": "이 프로젝트가 GitHub 저장소가 아니거나 gh에 로그인되어 있지 않습니다."},
  "deploy.failed": {"en": "Deployment failed: {0}", "ko": "배포 실패: {0}"},
  "deploy.busy": {"en": "A deployment is already running in this chat.", "ko": "이 채팅에서 이미 배포가 진행 중입니다."},
  "deploy.detect.first": {"en": "Refresh the deployment pipelines first.", "ko": "먼저 배포 파이프라인을 새로고침해 주세요."},
  "deploy.started": {"en": "Started {0} in {1}: {2}", "ko": "{1}에서 {0}을(를) 시작했습니다: {2}"},
  "deploy.succeeded": {"en": "{0} succeeded: {2}", "ko": "{0} 성공: {2}"},
  "deploy.finished": {"en": "{0} finished ({1}): {2}", "ko": "{0} 종료({1}): {2}"},
  "deploy.status.unavailable": {"en": "Stopped checking {0}: {1}. The run continues on GitHub: {2}", "ko": "{0} 상태 확인을 중단했습니다: {1}. 실행은 GitHub에서 계속됩니다: {2}"},
  "unit.archived": {"en": "This Work Unit is read-only. Start a new Work Unit to continue.", "ko": "정리된 Work Unit은 조회 전용입니다. 새 Work Unit에서 작업해 주세요."},
  "unit.pick.repository": {"en": "Select a repository from the worktree menu.", "ko": "워크트리 아이콘의 목록에서 저장소를 선택해 주세요."},
  "unit.create.title": {"en": "Create worktree", "ko": "워크트리 생성"},
  "unit.repository": {"en": "Repository", "ko": "저장소"},
  "unit.context.auto": {"en": "The branch is created from the task name. Conversation context is carried over automatically.", "ko": "작업 이름으로 브랜치를 만들고, 기존 대화의 맥락을 자동으로 전달합니다."},
  "unit.create.note": {"en": "Uncommitted changes stay in the original folder. The worktree is managed under ~/.agent-factory.", "ko": "미커밋 변경은 원본 폴더에 유지됩니다. 워크트리는 ~/.agent-factory 아래에서 관리됩니다."},
  "unit.cancel": {"en": "Cancel", "ko": "취소"},
  "unit.create.submit": {"en": "Create", "ko": "생성"},
  "unit.name": {"en": "Task name", "ko": "작업 이름"},
  "unit.name.required": {"en": "Enter a name.", "ko": "이름을 입력해 주세요."},
  "unit.base": {"en": "Base branch", "ko": "생성 기준 브랜치"},
  "unit.task.detail": {"en": "{0} · {1} → {2} · {3}\n{4}\nBase {5} · source changes excluded{6}{7}", "ko": "{0} · {1} → {2} · {3}\n{4}\n기준 {5} · 원본 변경 미포함{6}{7}"},
  "unit.task.merge": {"en": "\nIntegration commit {0}", "ko": "\n통합 커밋 {0}"},
  "unit.task.cleanup.pending": {"en": " · cleanup pending", "ko": " · 정리 대기"},
  "screen.snapshot.mismatch": {"en": "The Agent Factory plugin ({0}) is older than this extension, so the helper list may miss helpers. Update the plugin.", "ko": "Agent Factory 플러그인({0})이 이 익스텐션보다 오래되어 보조자 목록에서 보조자가 빠질 수 있습니다. 플러그인을 갱신해 주십시오."},
  "unit.task.creating": {"en": "Preparing Work Unit", "ko": "워크트리 준비 중"},
  "unit.task.active": {"en": "Isolated work", "ko": "격리 작업 중"},
  "unit.task.committing": {"en": "Saving task changes", "ko": "작업 변경 보존 중"},
  "unit.task.checking": {"en": "Checking task changes", "ko": "작업 검사 중"},
  "unit.task.integrating": {"en": "Integrating task", "ko": "작업 통합 중"},
  "unit.task.conflict": {"en": "Resolving integration conflict", "ko": "통합 충돌 해결 중"},
  "unit.task.merged": {"en": "Integrated", "ko": "통합 완료"},
  "unit.task.check-failed": {"en": "Integration check failed", "ko": "통합 검사 실패"},
  "unit.task.failed": {"en": "Integration failed", "ko": "통합 실패"},
  "unit.merge.missing": {"en": "The Work Unit to merge could not be found.", "ko": "병합할 Work Unit을 찾을 수 없습니다."},
  "unit.merge.target": {"en": "Merge target branch", "ko": "병합 대상 브랜치"},
  "unit.merge.empty": {"en": "No changed files", "ko": "변경 파일 없음"},
  "unit.merge.confirm": {"en": "Merge", "ko": "병합"},
  "unit.explorer.add.failed": {"en": "The worktree was created, but could not be added to Explorer.", "ko": "워크트리는 생성됐지만 탐색기에 추가하지 못했습니다."},
  "unit.explorer.remove.failed": {"en": "Cleanup completed, but removing the Explorer folder failed.", "ko": "정리는 완료됐지만 탐색기 폴더 제거에 실패했습니다."},
  "unit.branch.invalid": {"en": "Enter a valid Git branch name.", "ko": "유효한 Git 브랜치 이름을 입력해 주세요."},
  "unit.branch.exists": {"en": "That branch already exists in this repository. Enter a different name.", "ko": "이 저장소에 같은 브랜치가 있습니다. 다른 이름을 입력해 주세요."},
  "unit.direct.notice": {"en": "You are working directly on {0}. Create a worktree to isolate your work.", "ko": "현재 {0} 브랜치에서 직접 작업하고 있습니다. 작업을 분리하려면 워크트리를 생성해 주세요."},
  "unit.merge.review": {"en": "{0} → {1}\n{2}\nAfter a normal merge, the worktree and work branch are cleaned up when safe.", "ko": "{0} → {1}\n{2}\n일반 병합 후 안전한 경우 워크트리와 작업 브랜치를 정리합니다."},
  "unit.summary.request": {"en": "Request", "ko": "요청"},
  "unit.summary.result": {"en": "Decisions and results", "ko": "결정·결과"},
  "worktree.empty": {"en":"No Git repositories found.","ko":"Git 저장소를 찾지 못했습니다."},
  "worktree.isolated": {"en": "Worktree", "ko": "워크트리"},
  "worktree.workspace": {"en": "Workspace root", "ko": "워크스페이스 루트"},
  "worktree.conflicts": {"en": "Conflicts: {0}", "ko": "충돌: {0}"},
  "worktree.invalid": {"en": "The runtime returned invalid worktree information.", "ko": "런타임에서 잘못된 워크트리 정보를 반환했습니다."},
  "worktree.unsupported": {"en": "This runtime does not support conversation worktrees.", "ko": "이 런타임은 대화별 워크트리를 지원하지 않습니다."},
  "worktree.busy": {"en": "Finish the current run and queued messages before changing worktrees.", "ko": "실행 중인 작업과 대기 메시지를 처리한 뒤 워크트리를 변경해 주세요."},
  "worktree.failed": {"en": "Worktree operation failed: {0}", "ko": "워크트리 작업 실패: {0}"},
  "worktree.keep": {"en": "Keep uncommitted changes in the workspace", "ko": "미커밋 변경은 원본에 유지"},
  "worktree.copy": {"en": "Copy uncommitted changes; preserve the originals", "ko": "미커밋 변경 복사 · 원본 유지"},
  "worktree.changes": {"en": "Choose how to handle existing uncommitted changes", "ko": "기존 미커밋 변경 처리"},
  "worktree.location": {"en": "Worktree location", "ko": "워크트리 생성 위치"},
  "worktree.merged.notice": {"en": "Merge completed. This conversation now works in the original workspace.", "ko": "병합을 완료했습니다. 이 대화는 원래 워크스페이스에서 작업합니다."},
  "worktree.created.notice": {"en": "This conversation now works in its isolated worktree.", "ko": "이 대화는 격리된 워크트리에서 작업합니다."},

  "notes.explorer": {"en":"Explorer", "ko":"탐색기"},
  "notes.actions": {"en":"Note actions", "ko":"노트 작업"},
  "notes.more": {"en":"More note actions", "ko":"노트 더보기"},
  "notes.explorer.resize": {"en":"Resize explorer", "ko":"탐색기 너비 조절"},
  "notes.select": {"en":"Select a note", "ko":"노트를 선택하세요"},
  "notes.close.note": {"en":"Close note", "ko":"노트 닫기"},
  "notes.attach": {"en":"Attach files", "ko":"파일 첨부"},
  "notes.attachments": {"en":"Attachments", "ko":"첨부 파일"},
  "notes.attachment.open": {"en":"Open", "ko":"열기"},
  "notes.attachment.download": {"en":"Download", "ko":"다운로드"},
  "notes.attachment.remove": {"en":"Remove", "ko":"첨부 해제"},
  "notes.attachment.unavailable": {"en":"Preview unavailable", "ko":"미리보기를 불러올 수 없습니다"},
  "notes.attachment.zoom": {"en":"View larger", "ko":"크게 보기"},
  "notes.attachment.processing": {"en":"Processing…", "ko":"처리 중…"},
  "notes.attachment.failed": {"en":"Failed", "ko":"실패"},
  "notes.attachment.retry": {"en":"Retry", "ko":"다시 시도"},
  "notes.attachment.cancel": {"en":"Cancel", "ko":"취소"},
  "notes.attachment.dismiss": {"en":"Remove from list", "ko":"목록에서 제거"},
  "notes.attachment.drop": {"en":"Drop files to attach them to this note", "ko":"여기에 놓으면 이 노트에 첨부됩니다"},
  "notes.attachment.folder": {"en":"Folders cannot be attached. Choose files.", "ko":"폴더는 첨부할 수 없습니다. 파일을 선택해 주세요."},
  "notes.attachment.clipboard.remote": {"en":"Files copied in a file manager cannot be pasted while connected to a remote host. Drag them here or use Attach files.", "ko":"원격 호스트에 연결된 상태에서는 파일 탐색기에서 복사한 파일을 붙여넣을 수 없습니다. 이곳으로 끌어 놓거나 파일 첨부를 사용해 주세요."},
  "notes.attachment.missing": {"en":"An attachment is no longer available. Reopen the note and try again.", "ko":"첨부 파일을 찾을 수 없습니다. 노트를 다시 연 뒤 시도해 주세요."},
  "notes.folder.name": {"en":"Folder name", "ko":"폴더 이름"},
  "notes.folder.add": {"en":"New folder", "ko":"폴더 추가"},
  "notes.folder.default": {"en":"New folder", "ko":"새 폴더"},
  "notes.choose.chat": {"en":"Insert note into chat", "ko":"노트를 넣을 채팅 선택"},
  "notes.chat.closed": {"en":"Open the target chat, then open Notes from that chat.", "ko":"대상 채팅을 연 뒤 해당 채팅에서 노트 바로가기를 눌러 주세요."},
  "notes.insert.into": {"en":"Insert into {0}", "ko":"{0}에 삽입"},
  "notes.draft.busy": {"en":"Finish the current edit, then open the draft again from its chat.", "ko":"현재 편집을 마친 뒤 원래 채팅에서 초안을 다시 열어 주세요."},
  "notes.folder.invalid": {"en":"Enter a folder name without slashes, or press Escape to keep the current name.", "ko":"슬래시 없는 폴더 이름을 입력하거나 Esc로 현재 이름을 유지하세요."},
  "notes.folder.move": {"en":"Move to folder", "ko":"폴더로 이동"},
  "notes.title": {"en": "Notes", "ko": "노트"},
  "notes.scope": {"en": "Storage scope", "ko": "저장 범위"},
  "notes.global": {"en": "Global", "ko": "글로벌"},
  "notes.workspace": {"en": "Workspace", "ko": "워크스페이스"},
  "notes.new": {"en": "New note", "ko": "새 노트"},
  "notes.note.title": {"en": "Title", "ko": "제목"},
  "notes.body": {"en": "Note", "ko": "노트 본문"},
  "notes.placeholder": {"en": "Write freely…", "ko": "자유롭게 작성하세요…"},
  "notes.copy": {"en": "Copy text", "ko": "본문 복사"},
  "notes.insert": {"en": "Insert into input", "ko": "입력창에 넣기"},
  "notes.save.copy": {"en": "Save a copy", "ko": "사본으로 저장"},
  "notes.empty": {"en": "No notes yet.", "ko": "아직 노트가 없습니다."},
  "notes.search": {"en": "Search folders and note titles", "ko": "폴더명·노트 제목 검색"},
  "notes.search.placeholder": {"en": "Search…", "ko": "검색…"},
  "notes.search.empty": {"en": "No matching folders or notes.", "ko": "일치하는 폴더나 노트가 없습니다."},
  "notes.untitled": {"en": "Untitled", "ko": "제목 없음"},
  "notes.loading": {"en": "Loading…", "ko": "불러오는 중…"},
  "notes.save.unconfirmed": {"en": "Save confirmation is delayed. Your draft is kept. Checking saved content; you can save a copy.", "ko": "저장 확인이 지연되고 있습니다. 초안은 유지되며 저장 내용을 확인 중입니다. 사본으로 저장할 수 있습니다."},
  "dashboard.response.unconfirmed": {"en": "The response is delayed. Refresh to try again.", "ko": "응답이 지연되고 있습니다. 새로 고침으로 다시 조회할 수 있습니다."},
  "notes.share": {"en": "Share with AI", "ko": "AI에 공유"},
  "notes.unshare": {"en": "Stop sharing", "ko": "공유 해제"},
  "notes.access.failed": {"en": "Shared notes are unavailable: {0}", "ko": "공유 노트 조회를 사용할 수 없습니다: {0}"},
  "notes.failed": {"en": "Could not save/load: {0}", "ko": "저장·불러오기 실패: {0}"},
  "ui.status.item.unavailable": {"en":"Not shown now","ko":"현재 표시 안 됨"},
  "ui.status.item.unavailable.hint": {"en":"The current model or state does not provide this value, so it is hidden from the status bar. It reappears automatically when available.","ko":"현재 모델이나 상태에서 제공하지 않는 값이라 상태바에서 숨겨집니다. 사용할 수 있게 되면 자동으로 다시 표시됩니다."},
  "ui.status.item.unavailable.why": {"en":"Why it is not shown","ko":"표시되지 않는 이유"},
  "ui.fast.unavailable": {"en":"Why Fast is unavailable","ko":"빠른 모드를 쓸 수 없는 이유"},
  "ui.fast.unavailable.codex": {"en":"The current Codex account cannot use Fast.","ko":"지금 Codex 계정으로는 빠른 모드를 쓸 수 없습니다."},
  "ui.fast.unavailable.antigravity": {"en":"Antigravity models have no Fast mode.","ko":"Antigravity 모델에는 빠른 모드가 없습니다."},
  "ui.fast.unavailable.claude.model": {"en":"Claude offers Fast only on Opus 5.5, Opus 5 and Opus 4.8; this model has none.","ko":"Claude는 Opus 5.5·Opus 5·Opus 4.8에서만 빠른 모드를 제공합니다. 이 모델에는 없습니다."},
  "ui.fast.unavailable.claude.credits": {"en":"Claude Fast is billed to usage credits, so it is available only on an account with usage credits turned on.","ko":"Claude 빠른 모드는 사용 크레딧으로만 청구되므로, 사용 크레딧을 켠 계정에서만 쓸 수 있습니다."},
  "ui.sidebar.starting": {"en":"Starting Agent Factory…","ko":"Agent Factory를 시작하는 중입니다…"},
  "ui.sidebar.startup.failed": {"en":"Agent Factory could not start. {0} Run the new chat command to retry.","ko":"Agent Factory를 시작하지 못했습니다. {0} 새 채팅 명령으로 다시 시도해 주세요."},
  "ui.wsl.project.opened": {"en":"This project was opened in a new WSL window. Continue using Agent Factory in that window.","ko":"이 프로젝트를 새 WSL 창으로 열었습니다. 해당 창에서 Agent Factory를 사용해 주세요."},
  "ui.wsl.extension.required": {"en":"Codex was found in WSL ({0}). Install the Microsoft WSL extension (ms-vscode-remote.remote-wsl), then Retry to open this project there automatically.","ko":"WSL({0})에서 Codex를 찾았습니다. Microsoft WSL 확장(ms-vscode-remote.remote-wsl)을 설치한 뒤 재시도하시면 해당 환경에서 프로젝트가 자동으로 열립니다."},
  "ui.disable.all.bots": {"en":"Turn off all bots (all chats)","ko":"모든 봇 끄기 (전체 채팅)"},
  "ui.attach.local.files": {"en":"Attach files from this computer","ko":"내 컴퓨터에서 파일 첨부"},
  "ui.local.file.read.failed": {"en":"Unable to read the selected file.","ko":"선택한 파일을 읽을 수 없습니다."},
  "ui.agent.factory.is.not.ready.0.correct.the.codex.cli.setting.or.workspace.extension.host.environment.then.retry": {"en":"Agent Factory is not ready. {0} Correct the Codex CLI setting or workspace extension host environment, then Retry.","ko":"Agent Factory가 준비되지 않았습니다. {0} Codex CLI 설정 또는 workspace 익스텐션 호스트 환경을 수정한 뒤 재시도해 주세요."},
  "ui.background.continuation.label": {"en":"Automatic workflow continuation", "ko":"백그라운드 작업 자동 후속 처리"},
  "bot.model.label": {"en":"Conversation model (all bots)", "ko":"대화 모델 (모든 봇 공통)"},
  "bot.model.auto": {"en":"Default", "ko":"디폴트"},
  "bot.model.failed": {"en":"Could not save the model. Please try again.", "ko":"모델을 저장하지 못했습니다. 다시 시도해 주세요."},
  "bot.character.select": {"en":"Choose bot (all chats)", "ko":"봇 선택 (전체 채팅)"},
  "bot.current.character": {"en":"Current character: {0}", "ko":"현재 캐릭터: {0}"},
  "bot.name.lumi": {"en":"Lumi", "ko":"루미"},
  "bot.name.factory": {"en":"Factory Bot", "ko":"팩토리봇"},
  "bot.named.care": {"en":"Care for {0}", "ko":"{0} 돌보기"},
  "bot.named.talk": {"en":"Talk to {0}", "ko":"{0}에게 말하기"},
  "bot.named.prompt": {"en":"{0} prompt", "ko":"{0} 프롬프트"},
  "bot.named.shortcut": {"en":"Talk to {0} (from the input box)", "ko":"{0}에게 말하기 (입력창에서)"},
  "bot.actions": {"en":"Bot companion", "ko":"봇 돌보기"},
  "bot.prompt.save": {"en": "Save", "ko": "저장"},
  "bot.prompt.reset": {"en": "Use default", "ko": "기본값 사용"},
  "bot.prompt.failed": {"en": "Could not save. Your edits are preserved.", "ko": "저장하지 못했습니다. 작성한 내용은 유지됩니다."},
  "bot.talk": {"en":"Talk to the bot", "ko":"봇에게 말하기"},
  "bot.thinking": {"en":"Thinking…", "ko":"생각 중…"},
  "bot.talk.failed": {"en":"Could not receive Luna's reply. Your draft has been kept. Please try again.", "ko":"루나의 답변을 받지 못했습니다. 작성한 글은 유지됩니다. 다시 시도해 주세요."},
  "bot.reply.close": {"en":"Close reply", "ko":"답변 닫기"},
  "bot.play.prompt": {"en":"Start a conversational game with me now. Choose a short quiz or a last-letter word chain, preferably a different game from our previous one. Briefly explain the rules and give only the first question or starting word. Wait for my answer, then continue one turn at a time using our conversation history. Do not reveal quiz answers early or invent my turns. Change or stop the game when I ask.", "ko":"지금 나와 대화로 할 수 있는 놀이를 시작해 주세요. 간단한 퀴즈나 끝말잇기 중 하나를 골라 주세요. 이전에 한 놀이가 있으면 가능하면 다른 놀이를 골라 주세요. 규칙을 짧게 설명하고 첫 문제 또는 시작 단어만 제시한 다음 내 답을 기다려 주세요. 대화 이력을 바탕으로 한 차례씩 진행하고, 퀴즈 정답을 미리 공개하거나 내 차례를 대신하지 마세요. 내가 요청하면 놀이를 바꾸거나 끝내 주세요."},
  "bot.play": {"en":"Play together", "ko":"놀아주기"},
  "bot.fullness": {"en":"Fullness", "ko":"포만감"},
  "bot.happiness": {"en":"Mood", "ko":"기분"},
  "bot.energy": {"en":"Energy", "ko":"에너지"},
  "bot.growth": {"en":"Friendship {0} · Care {1}", "ko":"친밀도 {0} · 돌봄 {1}회"},
  "bot.pet": {"en":"Pet", "ko":"쓰다듬기"},
  "bot.praise": {"en":"Praise", "ko":"칭찬하기"},
  "bot.call": {"en":"Call", "ko":"부르기"},
  "bot.feed": {"en":"Feed the bot", "ko":"밥 주기"},
  "bot.sleep": {"en":"Sleep", "ko":"잠자기"},
  "bot.busy": {"en":"Available when the bot is idle.", "ko":"봇이 쉬고 있을 때 선택할 수 있습니다."},
  "activity.factory.help.title": {"en":"Check command help", "ko":"명령 도움말 확인"},
  "activity.factory.help.start": {"en":"Check task start command help", "ko":"작업 시작 명령 도움말 확인"},
  "activity.request.accepted": {"en":"Request accepted", "ko":"작업 요청 접수됨"},
  "activity.request.pending": {"en":"Submitting request", "ko":"작업 요청 중"},
  "activity.request.unconfirmed": {"en":"Request acceptance unconfirmed", "ko":"작업 요청 접수 확인 전"},
  "activity.request.failed": {"en":"Request command failed", "ko":"작업 요청 명령 실패"},
  "activity.factory.lessons.retrieve": {"en":"Find relevant lessons", "ko":"관련 교훈 조회"},
  "activity.factory.lessons.record": {"en":"Record a lesson", "ko":"교훈 기록"},
  "activity.factory.lessons.resolve": {"en":"Record lesson resolution", "ko":"교훈 해결 기록"},
  "activity.factory.lessons.audit": {"en":"Check lesson coverage", "ko":"교훈 누락 확인"},
  "activity.factory.lessons.apply": {"en":"Record rule application", "ko":"규칙 적용 기록"},
  "ui.conversation.user": {"en":"You", "ko":"사용자"},
  "ui.conversation.history": {"en":"Conversation history", "ko":"대화 내역"},
  "ui.user.questions.and.history": {"en":"Sent messages and conversation history", "ko":"보낸 메시지 및 대화 내역"},
  "ui.conversation.lists": {"en":"Conversation lists", "ko":"대화 목록"},
  "ui.conversation.empty": {"en":"No conversation history.", "ko":"대화 내역이 없습니다."},
  "ui.conversation.readonly": {"en":"Previous conversation · Read only", "ko":"이전 대화 · 읽기 전용"},
  "ui.conversation.entry": {"en":"{0} · {1} requests", "ko":"{0} · 요청 {1}개"},
  "ui.conversation.loading": {"en":"Loading conversation history…", "ko":"대화 내역을 불러오는 중입니다…"},
  "ui.conversation.failed": {"en":"Unable to load conversation history: {0}", "ko":"대화 내역을 불러오지 못했습니다: {0}"},
  "ui.conversation.search": {"en":"Search conversation history", "ko":"대화 내역 검색"},
  "ui.conversation.count": {"en":"{0} conversations", "ko":"대화 {0}개"},
  "ui.conversation.matches": {"en":"{0} matches · {1} conversations", "ko":"검색 결과 {0}개 · 대화 {1}개"},
  "ui.conversation.no.matches": {"en":"No conversation matches “{0}”.", "ko":"“{0}”에 맞는 대화가 없습니다."},
  "contracts.title": {"en":"Contracts", "ko":"계약 목록"},
  "contracts.empty": {"en":"No saved contracts.", "ko":"저장된 계약서가 없습니다."},
  "contracts.loading": {"en":"Loading contracts…", "ko":"계약 목록을 불러오는 중입니다…"},
  "contracts.failed": {"en":"Could not load contracts.", "ko":"계약 목록을 불러오지 못했습니다."},
  "flow.history": {"en":"Task history", "ko":"작업 내역"},
  "flow.display.needs-human-decision": {"en": "Awaiting decision", "ko": "결정 대기"},
  "flow.status.verifying": {"en": "Verifying", "ko": "검증 중"},
  "ui.docs.audit": {"en": "Periodic documents check", "ko": "정기 문서 점검"},
  "ui.docs.audit.off": {"en": "Off", "ko": "끔"},
  "ui.docs.audit.daily": {"en": "Daily", "ko": "매일"},
  "ui.docs.audit.weekly": {"en": "Weekly", "ko": "매주"},
  "ui.docs.audit.custom": {"en": "Every N hours", "ko": "시간 간격"},
  "ui.docs.audit.time": {"en": "Time", "ko": "실행 시각"},
  "ui.docs.audit.weekday": {"en": "Day", "ko": "요일"},
  "ui.docs.audit.hours": {"en": "Hours", "ko": "간격(시간)"},
  "ui.docs.audit.weekday.0": {"en": "Sunday", "ko": "일요일"},
  "ui.docs.audit.weekday.1": {"en": "Monday", "ko": "월요일"},
  "ui.docs.audit.weekday.2": {"en": "Tuesday", "ko": "화요일"},
  "ui.docs.audit.weekday.3": {"en": "Wednesday", "ko": "수요일"},
  "ui.docs.audit.weekday.4": {"en": "Thursday", "ko": "목요일"},
  "ui.docs.audit.weekday.5": {"en": "Friday", "ko": "금요일"},
  "ui.docs.audit.weekday.6": {"en": "Saturday", "ko": "토요일"},
  "docs.audit.history": {"en": "Document check history", "ko": "문서 점검 기록"},
  "docs.audit.pending": {"en": "Awaiting acceptance", "ko": "접수 대기"},
  "docs.audit.unavailable": {"en": "Unable to read run", "ko": "실행 조회 실패"},
  "docs.audit.noResult": {"en": "No report has been written yet.", "ko": "아직 작성된 점검 결과가 없습니다."},
  "general.startup": {"en": "On startup", "ko": "시작 시 화면"},
  "general.colorTheme": {"en": "Color theme", "ko": "색상 테마"},
  "general.colorTheme.auto": {"en": "Follow VS Code theme", "ko": "VS Code 테마 따르기"},
  "general.startup.restore": {"en": "Restore last chat", "ko": "마지막 채팅 복원"},
  "general.startup.new": {"en": "New chat", "ko": "새 채팅"},
  "general.notifications": {"en": "Notifications", "ko": "알림"},
  "general.display": {"en": "Display", "ko": "화면"},
  "general.execution": {"en": "Execution", "ko": "실행"},
  "general.completed": {"en": "Completed", "ko": "작업 완료"},
  "general.failed": {"en": "Failed", "ko": "작업 실패"},
  "general.decision": {"en": "Response needed", "ko": "응답 필요"},
  "general.background": {"en": "Only when viewing another screen", "ko": "다른 화면을 볼 때만"},
  "general.sound": {"en": "Notification sound", "ko": "알림 소리"},
  "general.notice.completed": {"en": "Agent Factory: {0} completed.", "ko": "Agent Factory: {0} 작업이 완료되었습니다."},
  "general.notice.failed": {"en": "Agent Factory: {0} failed.", "ko": "Agent Factory: {0} 작업이 실패했습니다."},
  "general.notice.decision": {"en": "Agent Factory: {0} needs your response.", "ko": "Agent Factory: {0}에 응답이 필요합니다."},
  "general.notice.open": {"en": "Open chat", "ko": "채팅 열기"},
  "general.notice.answer": {"en": "Answer", "ko": "답하러 가기"},
  "general.notice.decision.tool": {"en": "Agent Factory: {0} asks for approval.", "ko": "Agent Factory: {0}에서 승인을 기다립니다."},
  "general.notice.decision.plan": {"en": "Agent Factory: {0} has a plan to review.", "ko": "Agent Factory: {0}에서 계획 확인을 기다립니다."},
  "general.notice.decision.question": {"en": "Agent Factory: {0} asks a question.", "ko": "Agent Factory: {0}에서 질문에 답을 기다립니다."},
  "general.notice.helper.completed": {"en": "Agent Factory: helper finished — {0}", "ko": "Agent Factory: 보조자 완료 — {0}"},
  "general.notice.helper.failed": {"en": "Agent Factory: helper failed — {0}", "ko": "Agent Factory: 보조자 실패 — {0}"},
  "general.notice.helper.decision": {"en": "Agent Factory: helper asks a question — {0}", "ko": "Agent Factory: 보조자 질문 — {0}"},
  "general.notice.helper.open": {"en": "Show helper", "ko": "보조자 보기"},
  "general.notice.helper.request.tool": {"en": "Agent Factory: a helper asks for approval — {0}", "ko": "Agent Factory: 보조자 승인 요청 — {0}"},
  "general.notice.helper.request.plan": {"en": "Agent Factory: a helper has a plan to review — {0}", "ko": "Agent Factory: 보조자 계획 확인 — {0}"},
  "general.notice.helper.request.question": {"en": "Agent Factory: a helper asks a question — {0}", "ko": "Agent Factory: 보조자 질문 — {0}"},
  "flow.review.changes-requested": {"en": "Changes requested", "ko": "수정 요청"},
  "flow.review.accepted": {"en": "Accepted", "ko": "반영 승인"},
  "flow.review.discarded": {"en": "Discarded", "ko": "폐기"},
  "flow.review.detail": {"en": "Recorded decision on the Scribe draft: {0}", "ko": "보조자 · 문서 초안에 기록된 결정입니다: {0}"},
  "flow.task.count": {"en":"{0} tasks", "ko":"작업 {0}개"},
  "ui.history.previous": {"en":"Earlier messages", "ko":"이전 메시지"},
  "ui.history.next": {"en":"Later messages", "ko":"다음 메시지"},
  "ui.history.older": {"en":"Load earlier messages", "ko":"이전 대화 불러오기"},
  "ui.goal.active.send": {"en":"Goal active · Send message (Enter)", "ko":"Goal 활성 · 메시지 전송 (Enter)"},
  "ui.goal.active.queue": {"en":"Goal active · Add message to queue (Enter)", "ko":"Goal 활성 · 대기열에 메시지 추가 (Enter)"},
  "flow.dismiss": {"en":"Delete", "ko":"삭제"},
  "flow.delete.detail": {"en":"Delete this task's saved execution history", "ko":"이 작업의 저장된 실행 기록을 삭제합니다"},
  "flow.stop": {"en":"Stop", "ko":"중지"},
  "flow.header.scribe": {"en":"Helper · Docs {0}", "ko":"보조자 · 문서 {0}"},
  "flow.header.verifier": {"en":"Helper · Verify {0}", "ko":"보조자 · 검증 {0}"},
  "flow.stop.pending": {"en":"Stopping…", "ko":"중지 중…"},
  "flow.stop.multi.unsupported": {"en":"Stopping one task in a multi-task Loop is unsupported", "ko":"여러 작업을 포함한 Loop에서는 개별 중지를 지원하지 않습니다"},
  "flow.stop.unbound": {"en":"No cancellable run is bound to this task", "ko":"이 항목에 중지 가능한 실행이 연결되지 않았습니다"},
  "flow.close.failed": {"en":"Close failed workflow", "ko":"실패한 작업 흐름 종료"},
  "flow.decision.title": {"en":"Revision limit reached", "ko":"수정 상한 도달"},
  "flow.integration.merged": {"en":"Integration completed", "ko":"통합 완료"},
  "flow.integration.checking": {"en":"Integration checks running", "ko":"통합 검사 중"},
  "flow.integration.preserved": {"en":"Work completed; integration pending", "ko":"Work 완료 · 통합 보류"},
  "flow.integration.partial": {"en":"Work completed; partial integration", "ko":"Work 완료 · 일부 통합"},
  "flow.integration.not-requested": {"en":"Integration not requested", "ko":"통합 요청 없음"},
  "flow.decision.revisions": {"en":"Revisions used: {0} of {1}", "ko":"수정 {0}/{1}회 사용"},
  "flow.decision.revisions.used": {"en":"Revisions used: {0}", "ko":"수정 {0}회 사용"},
  "flow.decision.findings": {"en":"Open findings: {0}", "ko":"남은 지적 {0}건"},
  "flow.decision.continue": {"en":"Continue", "ko":"계속"},
  "flow.decision.continue.detail": {"en":"Continue with {0} more revisions", "ko":"수정 {0}회를 추가해 계속"},
  "flow.decision.stop": {"en":"Stop", "ko":"중지"},
  "flow.decision.stop.detail": {"en":"Stop and end this workflow", "ko":"이 작업 흐름을 종료"},
  "flow.role.worker": {"en":"Helper · Fix", "ko":"보조자 · 수정"},
  "flow.role.expert": {"en":"Helper · Build", "ko":"보조자 · 개발"},
  "flow.role.explorer": {"en":"Helper · Explore", "ko":"보조자 · 탐색"},
  "flow.role.scribe": {"en":"Helper · Docs", "ko":"보조자 · 문서"},
  "flow.role.designer": {"en":"Helper · Image", "ko":"보조자 · 이미지"},
  "flow.role.unassigned": {"en":"Unassigned", "ko":"미배정"},
  "flow.role.unavailable": {"en":"Role unavailable", "ko":"역할 미제공"},
  "ui.captured.run.model": {"en":"Captured run model", "ko":"실행에 기록된 모델"},
  "ui.next.message.model": {"en":"Next message", "ko":"다음 전송"},
  "flow.model.unavailable": {"en":"Model unavailable", "ko":"모델 미제공"},
  "flow.duration.minutes": {"en":"{0}m", "ko":"{0}분"},
  "flow.duration.hours": {"en":"{0}h", "ko":"{0}시간"},
  "flow.duration.elapsed": {"en":"Elapsed: {0}s\nStarted: {1}", "ko":"경과: {0}초\n시작: {1}"},
  "flow.duration.finished": {"en":"Duration: {0}s\nStarted: {1}\nFinished: {2}", "ko":"소요: {0}초\n시작: {1}\n종료: {2}"},
  "flow.activity.label": {"en":"Current activity: {0}", "ko":"현재 작업: {0}"},
  "flow.assignment.worker.assigned": {"en":"Helper · Fix assigned", "ko":"보조자 · 수정 배정"},
  "flow.assignment.worker.count": {"en":"Helper · Fix: {0}", "ko":"보조자 · 수정 {0}명"},
  "flow.assignment.worker.unassigned": {"en":"Helper · Fix unassigned", "ko":"보조자 · 수정 미배정"},
  "flow.assignment.expert.assigned": {"en":"Helper · Build assigned", "ko":"보조자 · 개발 배정"},
  "flow.assignment.expert.count": {"en":"Helper · Build: {0}", "ko":"보조자 · 개발 {0}명"},
  "flow.assignment.expert.unassigned": {"en":"Helper · Build unassigned", "ko":"보조자 · 개발 미배정"},
  "flow.assignment.explorer.count": {"en":"Helper · Explore: {0}", "ko":"보조자 · 탐색 {0}명"},
  "flow.assignment.scribe.count": {"en":"Helper · Docs: {0}", "ko":"보조자 · 문서 {0}명"},
  "flow.assignment.designer.count": {"en":"Helper · Image: {0}", "ko":"보조자 · 이미지 {0}명"},
  "flow.assignment.unrecorded": {"en":"No record", "ko":"기록 없음"},
  "flow.assignment.unrecorded.count": {"en":"No record: {0}", "ko":"기록 없음 {0}명"},
  "flow.summary.count": {"en":"{0}: {1}", "ko":"{0} {1}개"},
  "ui.sidebar.archived.empty": { "en": "Agents are archived. Use Restore Archived Agent to bring them back.", "ko": "에이전트가 보관되어 있습니다. ‘보관한 에이전트 복원’으로 다시 표시할 수 있습니다." },
  "ui.sidebar.restore": { "en": "Find Conversation", "ko": "대화 찾기" },
  "ui.delete": { "en": "Delete", "ko": "삭제" },
  "ui.sidebar.delete.confirm": { "en": "Permanently delete ‘{0}’ and its Agent Factory conversation and execution records?", "ko": "‘{0}’ 에이전트와 Agent Factory 대화·실행 기록을 영구 삭제하시겠습니까?" },
  "ui.sidebar.delete.title": { "en": "Delete agent", "ko": "에이전트 삭제" },
  "ui.sidebar.delete.confirm.tasks": {"en": "Permanently delete ‘{0}’, its Agent Factory conversation and execution records, and the records of {1} ended helper tasks it dispatched?", "ko": "‘{0}’ 에이전트와 Agent Factory 대화·실행 기록, 그리고 이 채팅이 맡긴 끝난 보조자 작업 {1}건의 기록을 영구 삭제하시겠습니까?"},
  "ui.sidebar.delete.unavailable": { "en": "Agent deletion is unavailable in this runtime.", "ko": "현재 런타임에서는 에이전트 삭제를 사용할 수 없습니다." },
  "ui.sidebar.delete.busy": { "en": "Finish active execution and queued messages before deleting this agent.", "ko": "실행 중인 작업과 대기 메시지를 처리한 뒤 에이전트를 삭제해 주세요." },
  "ui.sidebar.delete.failed": { "en": "Could not delete ‘{0}’.", "ko": "‘{0}’ 에이전트를 삭제하지 못했습니다." },
  "ui.sidebar.delete.refused.active": { "en": "This agent, or a task it dispatched, still has an active run, workflow or Goal. Finish or stop it, then delete the agent.", "ko": "이 에이전트나 이 채팅이 맡긴 작업에 아직 진행 중인 실행·워크플로 또는 목표가 있습니다. 완료하거나 중지한 뒤 삭제해 주세요." },
  "ui.sidebar.delete.refused.process": { "en": "An execution process for this agent is still alive or its termination could not be confirmed. Try again after it exits.", "ko": "이 에이전트의 실행 프로세스가 아직 살아 있거나 종료를 확인할 수 없습니다. 프로세스가 끝난 뒤 다시 시도해 주세요." },
  "ui.sidebar.delete.refused.shared": {"en": "Helpers' task records created from this chat still reference it. Delete those tasks from the task history first.", "ko": "이 채팅에서 만든 보조자의 작업 기록이 아직 이 채팅을 참조하고 있습니다. 작업 이력에서 해당 작업을 먼저 삭제해 주세요."},
  "ui.sidebar.delete.refused.work.unit": { "en": "Work Unit chats and their workspace recovery records are preserved and cannot be deleted here.", "ko": "Work Unit 채팅과 작업 공간 복구 기록은 보존 대상이라 여기서 삭제할 수 없습니다." },
  "ui.sidebar.delete.refused.incomplete": { "en": "Some execution records of this agent are incomplete. Inspect them before deleting the agent.", "ko": "이 에이전트의 일부 실행 기록이 완결되지 않았습니다. 기록을 확인한 뒤 삭제해 주세요." },
  "ui.sidebar.delete.refused.owner": {"en": "Only an owner chat can be deleted from the sidebar.", "ko": "사이드바에서는 담당자 채팅만 삭제할 수 있습니다."},
  "ui.sidebar.delete.refused.path": { "en": "The agent's storage contains an unsafe file entry, so it was not deleted.", "ko": "에이전트 저장소에 안전하지 않은 파일 항목이 있어 삭제하지 않았습니다." },
  "ui.sidebar.delete.pending": { "en": "Agent deletion is already in progress.", "ko": "에이전트 삭제가 진행 중입니다." },
  "ui.sidebar.state.working": { "en": "Working", "ko": "작업 중" },
  "ui.sidebar.state.waiting": { "en": "Needs reply", "ko": "답변 필요" },
  "ui.sidebar.time.now": { "en": "just now", "ko": "방금" },
  "ui.sidebar.time.minutes": { "en": "{0} min ago", "ko": "{0}분 전" },
  "ui.sidebar.time.hours": { "en": "{0} h ago", "ko": "{0}시간 전" },
  "ui.sidebar.time.days": { "en": "{0} d ago", "ko": "{0}일 전" },
  "ui.sidebar.helpers": { "en": "{0} helpers", "ko": "보조자 {0}" },
  "ui.providers.none.detected": {"en":"No Codex, Claude Code or Antigravity CLI was detected. Set a CLI path in Agent Factory chat Settings › Providers.","ko":"Codex, Claude Code, Antigravity CLI를 찾지 못했습니다. Agent Factory 채팅의 설정 › 공급자에서 CLI 경로를 지정하세요."},
  "ui.plugin.dependency.warning": {"en":"Agent Factory plugin setup needs attention. Chat remains available; adjust the plugin in Settings. {0}","ko":"Agent Factory 플러그인 설정을 확인해 주세요. 채팅은 계속 사용할 수 있으며 설정에서 플러그인을 조정할 수 있습니다. {0}"},
  "ui.providers.none.chat": {"en":"No CLI detected. Install one or set its path in Settings › Providers.","ko":"감지된 CLI가 없습니다. 설정 › 공급자에서 설치하거나 경로를 지정하세요."},
  "ui.providers": {"en":"CLI","ko":"CLI"},
  "ui.providers.add.path": {"en":"Set another CLI path","ko":"다른 CLI 경로 지정"},
  "ui.providers.detect": {"en":"Detect again","ko":"다시 감지"},
  "ui.providers.detecting": {"en":"Detecting…","ko":"감지 중…"},
  "ui.providers.path": {"en":"{0} path","ko":"{0} 경로"},
  "ui.providers.path.placeholder": {"en":"Absolute path to the executable","ko":"실행 파일 절대 경로"},
  "ui.providers.pick": {"en":"Browse","ko":"찾기"},
  "ui.providers.pick.title": {"en":"Select CLI executable","ko":"CLI 실행 파일 선택"},
  "ui.providers.clear": {"en":"Auto","ko":"자동"},
  "ui.providers.configured.invalid": {"en":"The saved path cannot be executed. Check the path below or use auto-detect.","ko":"저장된 경로를 실행할 수 없습니다. 아래 경로를 확인하거나 자동 감지를 사용하세요."},
  "ui.providers.plugin.failed": {"en":"Plugin setup failed: {0}","ko":"플러그인 설정 실패: {0}"},
  "ui.providers.plugin.version.failed": {"en":"Cannot read the installed plugin version: {0}","ko":"설치된 플러그인 버전을 읽을 수 없음: {0}"},
  "ui.providers.update.now": {"en":"Update now","ko":"지금 업데이트"},
  "ui.providers.factory.title": {"en":"Agent Factory","ko":"Agent Factory"},
  "ui.providers.path.manual": {"en":"Manual path","ko":"수동 경로"},
  "ui.providers.update.updating": {"en":"Updating…","ko":"업데이트 중…"},
  "ui.providers.update.available": {"en":"Update required","ko":"업데이트 필요"},
  "ui.providers.factory.version.label": {"en":"Agent Factory plugin version for all detected providers","ko":"감지된 모든 공급자용 Agent Factory 플러그인 버전"},
  "ui.providers.cli.version.label": {"en":"{0} CLI version","ko":"{0} CLI 버전"},
  "ui.providers.version.loading": {"en":"Loading versions…","ko":"버전 불러오는 중…"},
  "ui.providers.version.unavailable": {"en":"Version list unavailable","ko":"버전 목록을 가져올 수 없음"},
  "ui.providers.version.select": {"en":"Select a version","ko":"버전 선택"},
  "ui.providers.version.none": {"en":"No installable versions","ko":"설치 가능한 버전 없음"},
  "ui.providers.dependencies.save": {"en":"Save","ko":"저장"},
  "ui.providers.dependencies.unavailable": {"en":"Could not find or run {0}. Select its executable and try again.","ko":"{0} 실행 파일을 찾거나 실행하지 못했습니다. 실행 파일을 지정해 다시 확인해 주세요."},
  "ui.providers.dependencies.library.unavailable": {"en":"Could not import PyYAML in the selected Python environment.","ko":"선택한 Python 환경에서 PyYAML을 불러올 수 없습니다."},
  "ui.providers.dependency.invalid": {"en":"Could not verify {0} at this absolute executable path. The previous setting was kept.","ko":"지정한 실행 파일의 절대 경로에서 {0} 버전을 확인할 수 없습니다. 기존 설정을 유지했습니다."},
  "ui.providers.dependency.missing": {"en":"{0} missing","ko":"{0} 없음"},
  "ui.providers.testTools.checking": {"en":"Checking {0}…","ko":"{0} 확인 중…"},
  "ui.providers.managed.download": {"en":"Downloading the installer for {0}…","ko":"{0}에 설치할 도구를 내려받는 중…"},
  "ui.providers.managed.environment": {"en":"Installing Python, Git, Node.js and PyYAML into {0}…","ko":"{0}에 Python·Git·Node.js·PyYAML 설치 중…"},
  "ui.providers.managed.cleanup": {"en":"Finishing the install in {0}…","ko":"{0} 설치 마무리 중…"},
  "ui.providers.managed.elsewhere": {"en":"Another window is installing into {0}…","ko":"다른 창에서 {0}에 설치 중…"},
  "ui.providers.managed.failed": {"en":"Could not install into the recommended folder: {0}","ko":"권장 경로에 설치하지 못했습니다: {0}"},
  "ui.providers.managed.retry": {"en":"Retry","ko":"다시 시도"},
  "ui.providers.factory.copy.missing": {"en":"Install folder not found","ko":"설치 폴더를 찾지 못함"},
  "ui.providers.factory.copy": {"en":"{1} for {0}","ko":"{0}용 {1}"},
  "ui.providers.factory.plugin": {"en":"Plugin","ko":"플러그인"},
  "ui.providers.factory.runtime": {"en":"Runtime software","ko":"실행 환경"},
  "ui.providers.factory.testing": {"en":"Test tools","ko":"테스트 도구"},
  "ui.providers.factory.toolServer.present": {"en":"Tool server","ko":"도구 서버"},
  "ui.providers.factory.toolServer.missing": {"en":"No tool server","ko":"도구 서버 없음"},
  "ui.providers.factory.toolServer.outdated": {"en":"No tool server · updating the plugin","ko":"도구 서버 없음 · 플러그인 업데이트 중"},
  "ui.providers.group.external": {"en":"External providers","ko":"외부 공급자"},
  "ui.providers.testTools.unsupported": {"en":"The connected Agent Factory runtime does not support test tools.","ko":"연결된 Agent Factory 런타임이 테스트 도구를 지원하지 않습니다."},
  "ui.providers.version.mixed": {"en":"Versions differ by provider","ko":"공급자별 버전 다름"},
  "ui.providers.version.unknown": {"en":"Installed version unknown","ko":"설치 버전 확인 불가"},
  "ui.providers.version.installed": {"en":"{0} (installed)","ko":"{0} (설치됨)"},
  "ui.providers.version.fixed": {"en":"This CLI cannot install a chosen version","ko":"이 CLI는 버전을 골라 설치할 수 없습니다"},
  "ui.providers.install": {"en":"Install","ko":"설치"},
  "ui.providers.installing": {"en":"Installing…","ko":"설치 중…"},
  "ui.providers.version.new": {"en":"New {0}","ko":"새 버전 {0}"},
  "ui.providers.version.new.label": {"en":"Select new version {0} (installed {1})","ko":"새 버전 {0} 선택 (설치됨 {1})"},
  "ui.providers.tab": {"en":"Providers","ko":"공급자"},
  "ui.providers.version.plugin": {"en":"Plugin {0}","ko":"플러그인 {0}"},
  "ui.providers.auth.signed-in": {"en":"Signed in","ko":"로그인됨"},
  "ui.providers.auth.signed-in.api-key": {"en":"Signed in · API key","ko":"로그인됨 · API 키"},
  "ui.providers.auth.signed-out": {"en":"Sign-in required","ko":"로그인 필요"},
  "ui.providers.auth.unknown": {"en":"Cannot check","ko":"확인 불가"},
  "ui.providers.auth.unknown.unsupported": {"en":"Cannot check · not supported by the CLI","ko":"확인 불가 · CLI 미지원"},
  "ui.providers.auth.unknown.timeout": {"en":"Cannot check · timed out","ko":"확인 불가 · 시간 초과"},
  "ui.providers.auth.unknown.error": {"en":"Cannot check · error","ko":"확인 불가 · 오류"},
  "ui.providers.auth.missing": {"en":"No CLI","ko":"CLI 없음"},
  "ui.providers.auth.checking": {"en":"Checking sign-in…","ko":"로그인 확인 중…"},
  "ui.providers.auth.signing-in": {"en":"Signing in…","ko":"로그인 진행 중"},
  "ui.providers.auth.refresh.label": {"en":"Refresh {0} sign-in status","ko":"{0} 로그인 상태 새로고침"},
  "ui.providers.login": {"en":"Sign in","ko":"로그인"},
  "ui.providers.login.label": {"en":"Sign in to {0} in the terminal","ko":"터미널에서 {0} 로그인"},
  "ui.providers.login.terminal": {"en":"{0} sign-in","ko":"{0} 로그인"},
  "ui.providers.login.already": {"en":"{0} is already signed in. Open its session in a terminal to switch accounts.","ko":"{0}에 이미 로그인되어 있습니다. 계정을 바꾸려면 터미널에서 세션을 열어 주십시오."},
  "ui.providers.login.open-session": {"en":"Open session","ko":"세션 열기"},
  "ui.providers.setup.one": {"en":"Install","ko":"설치"},
  "ui.providers.setup.all": {"en":"Install all","ko":"모두 설치"},
  "ui.providers.setup.running": {"en":"Installing…","ko":"설치 중…"},
  "ui.providers.setup.missing": {"en":"Not installed: {0}","ko":"설치되지 않음: {0}"},
  "ui.providers.setup.terminal": {"en":"Agent Factory setup","ko":"Agent Factory 설치"},
  "ui.providers.setup.unavailable": {"en":"No installer is known for this system. Install it manually, then set its path.","ko":"이 시스템에 맞는 설치 방법을 찾지 못했습니다. 직접 설치한 뒤 경로를 지정하세요."},
  "ui.providers.repair": {"en":"Fix with AI","ko":"AI로 해결"},
  "ui.providers.repair.request": {"en":"Fix this Agent Factory provider setup error.\n- Provider: {0}\n- CLI path: {1}\n- Error: {2}\n\nFind the cause using the Agent Factory diagnostics (the \"Agent Factory\" output channel and the diagnostics folder in the extension's global storage), fix it, run the same check again to confirm, and report the result. Ask me first before sudo, signing in to another account, deleting files or anything else hard to undo.","ko":"Agent Factory 공급자 설정 오류를 해결해 주세요.\n- 공급자: {0}\n- CLI 경로: {1}\n- 오류: {2}\n\nAgent Factory 진단 기록(\"Agent Factory\" 출력 채널과 익스텐션 전역 저장소의 diagnostics 폴더)으로 원인을 찾아 고치고, 같은 확인을 다시 실행해 해결됐는지 확인한 뒤 결과를 알려 주세요. sudo, 다른 계정 로그인, 파일 삭제처럼 되돌리기 어려운 작업은 먼저 저에게 확인해 주세요."},
  "ui.providers.login.unavailable": {"en":"Sign-in could not start because the CLI path cannot be used.","ko":"CLI 경로를 사용할 수 없어 로그인을 시작하지 못했습니다."},
  "ui.settings": {
    "en": "Settings",
    "ko": "설정"
  },
  "ui.general": {
    "en": "General",
    "ko": "일반"
  },
  "ui.status.bar": {
    "en": "Status bar",
    "ko": "상태바"
  },
  "ui.bot": {
    "en": "Bot",
    "ko": "봇"
  },
  "ui.keyboard.shortcuts": {
    "en": "Keyboard shortcuts",
    "ko": "단축키"
  },
  "ui.close.settings": {
    "en": "Close settings",
    "ko": "설정 닫기"
  },
  "ui.settings.categories": {
    "en": "Settings categories",
    "ko": "설정 분류"
  },
  "ui.permissions": {
    "en": "Permissions",
    "ko": "실행 권한"
  },
  "ui.execution.permissions": {
    "en": "Execution permissions",
    "ko": "실행 권한"
  },
  "ui.display.language": {
    "en": "Display language",
    "ko": "화면 언어"
  },
  "ui.automatic.vs.code": {
    "en": "Automatic (VS Code)",
    "ko": "자동 (VS Code 언어)"
  },
  "ui.cli.default": {
    "en": "CLI default",
    "ko": "CLI 기본값"
  },
  "ui.keep.current.policy": {
    "en": "Keep current policy",
    "ko": "현재 정책 유지"
  },
  "ui.workspace.write": {
    "en": "Workspace write",
    "ko": "작업 공간 쓰기"
  },
  "ui.full.access": {
    "en": "Full access",
    "ko": "전체 접근"
  },
  "ui.read.only": {
    "en": "Read-only",
    "ko": "읽기 전용"
  },
  "ui.bypass": {
    "en": "Bypass",
    "ko": "승인 생략 (Bypass)"
  },
  "ui.inherit.the.current.session.or.cli.permission.policy": {
    "en": "Inherit the current session or CLI permission policy.",
    "ko": "현재 세션 또는 CLI의 권한 정책을 따릅니다."
  },
  "ui.allow.writes.within.the.workspace.other.actions.follow.the.host.approval.policy": {
    "en": "Allow writes within the workspace; other actions follow the host approval policy.",
    "ko": "작업 공간 내 쓰기를 허용하며, 그 외 작업은 호스트 승인 정책을 따릅니다."
  },
  "ui.allow.filesystem.access.outside.the.workspace.approvals.still.follow.the.host.policy": {
    "en": "Allow filesystem access outside the workspace; approvals still follow the host policy.",
    "ko": "작업 공간 밖의 파일 접근을 허용하며, 승인은 호스트 정책을 따릅니다."
  },
  "ui.agent.settings": {
    "en": "Agent settings",
    "ko": "에이전트 설정"
  },
  "ui.models.and.reasoning": {
    "en": "Models and reasoning",
    "ko": "모델 및 추론"
  },
  "ui.agent": {
    "en": "Agent",
    "ko": "에이전트"
  },
  "ui.model": {
    "en": "Model",
    "ko": "모델"
  },
  "ui.model.vendor": {
    "en": "Model vendor",
    "ko": "모델 제공사"
  },
  "ui.model.fallback": { "en": "Fallback model", "ko": "대체 모델" },
  "ui.model.fallback.none": { "en": "None available", "ko": "사용 가능 모델 없음" },
  "ui.model.fallback.hint": { "en": "Model used when the current provider reaches its usage limit", "ko": "현재 공급자의 사용 한도가 찼을 때 사용할 모델" },
  "ui.model.provider.fixed": {"en":"This conversation keeps its current model provider.","ko":"이 대화는 현재 모델 공급자를 유지합니다."},
  "ui.model.change.unavailable.active.chat": {
    "en": "The current CLI cannot change the model in this ongoing conversation.",
    "ko": "현재 CLI는 진행 중인 대화에서 모델을 변경할 수 없습니다."
  },
  "flow.activity.reasoning": {"en": "Reasoning", "ko": "추론 중"},
  "flow.activity.analyzing": {"en": "Analyzing request", "ko": "요청 분석 중"},
  "ui.reasoning": {
    "en": "Reasoning",
    "ko": "추론"
  },
  "ui.reasoning.change.unavailable.active.chat": {
    "en": "The current CLI cannot change the reasoning level in this ongoing conversation.",
    "ko": "현재 CLI는 진행 중인 대화에서 추론 수준을 변경할 수 없습니다."
  },
  "ui.context.compaction": {
    "en": "Context compaction",
    "ko": "컨텍스트 압축"
  },
  "ui.context.compaction.started": {
    "en": "Compacting context",
    "ko": "컨텍스트 압축 중"
  },
  "ui.context.compaction.completed": {
    "en": "Context compaction completed",
    "ko": "컨텍스트 압축 완료"
  },
  "ui.context.compaction.interrupted": {
    "en": "Context compaction interrupted",
    "ko": "컨텍스트 압축 중단됨"
  },
  "ui.main": {"en": "Owner", "ko": "담당자"},
  "ui.copy.answer": {"en":"Copy answer", "ko":"답변 복사"},
  "ui.copy.question": {
    "en": "Copy question",
    "ko": "질문 복사"
  },
  "ui.work": {
    "en": "Work",
    "ko": "작업"
  },
  "ui.role.main": {
    "en": "Owner",
    "ko": "담당자"
  },
  "ui.role.direct": {"en": "Owner", "ko": "담당자"},
  "ui.role.router": {"en": "Owner", "ko": "담당자"},
  "ui.role.work": {
    "en": "Helper · Build",
    "ko": "보조자 · 개발"
  },
  "ui.role.workLight": {
    "en": "Helper · Fix",
    "ko": "보조자 · 수정"
  },
  "ui.role.explore": {
    "en": "Helper · Explore",
    "ko": "보조자 · 탐색"
  },
  "ui.role.scribe": {
    "en": "Helper · Docs",
    "ko": "보조자 · 문서"
  },
  "ui.role.designer": { "en": "Helper · Image", "ko": "보조자 · 이미지" },
  "ui.role.verification": {
    "en": "Helper · Verify",
    "ko": "보조자 · 검증"
  },
  "ui.role.resolver": {
    "en": "Resolver",
    "ko": "해결사"
  },
  "ui.task.name.unavailable": {
    "en": "Task name not recorded",
    "ko": "작업 이름 미기록"
  },
  "ui.verification": {
    "en": "Verification",
    "ko": "검증"
  },
  "ui.verification.role": {
    "en": "Helper · Verify",
    "ko": "보조자 · 검증"
  },
  "ui.default": {
    "en": "Default",
    "ko": "기본값"
  },
  "ui.available": {
    "en": "Available",
    "ko": "사용 가능"
  },
  "ui.show.bot": {
    "en": "Show bot",
    "ko": "봇 표시"
  },
  "ui.animate.bot": {
    "en": "Animate bot",
    "ko": "봇 애니메이션"
  },
  "ui.keyboard.controls.in.this.chat": {
    "en": "Keyboard controls in this chat",
    "ko": "현재 채팅에서 사용할 수 있는 키 조작"
  },
  "ui.send.message": {
    "en": "Send message",
    "ko": "메시지 보내기"
  },
  "ui.new.line": {
    "en": "New line",
    "ko": "줄바꿈"
  },
  "ui.shortcuts.input.previous": {
    "en": "Previous input",
    "ko": "이전 입력"
  },
  "ui.shortcuts.input.next": {
    "en": "Next input",
    "ko": "다음 입력"
  },
  "ui.close.settings.or.an.open.menu": {
    "en": "Close settings or an open menu",
    "ko": "설정 또는 열린 메뉴 닫기"
  },
  "ui.run.status": {
    "en": "Run status",
    "ko": "실행 상태"
  },
  "ui.active.agents": {
    "en": "Active agents",
    "ko": "실행 중인 에이전트"
  },
  "ui.project": {
    "en": "Project",
    "ko": "프로젝트"
  },
  "ui.git.branch": {
    "en": "Git branch",
    "ko": "Git 브랜치"
  },
  "ui.content.remaining.percentage": {
    "en": "Content remaining percentage",
    "ko": "남은 컨텍스트 비율"
  },
  "ui.queued.messages": {
    "en": "Queued messages",
    "ko": "대기 메시지"
  },
  "ui.chat.name": {
    "en": "Chat name",
    "ko": "채팅 이름"
  },
  "ui.agent.role": {
    "en": "Agent role",
    "ko": "에이전트 역할"
  },
  "ui.elapsed.time": {
    "en": "Elapsed time",
    "ko": "경과 시간"
  },
  "ui.runtime.connection": {
    "en": "Runtime connection",
    "ko": "런타임 연결"
  },
  "ui.selected.model": {
    "en": "Selected model",
    "ko": "선택한 모델"
  },
  "ui.selected.reasoning.effort": {
    "en": "Selected reasoning effort",
    "ko": "선택한 추론 수준"
  },
  "ui.fast.setting": {
    "en": "Fast setting",
    "ko": "빠른 모드"
  },
  "ui.task.mode": {
    "en": "Task mode",
    "ko": "작업 모드"
  },
  "ui.content.tokens.used": {
    "en": "Content tokens used",
    "ko": "사용한 컨텍스트 토큰"
  },
  "ui.content.tokens.remaining": {
    "en": "Content tokens remaining",
    "ko": "남은 컨텍스트 토큰"
  },
  "ui.content.used.percentage": {
    "en": "Content used percentage",
    "ko": "사용한 컨텍스트 비율"
  },
  "ui.content.window.tokens": {
    "en": "Content window tokens",
    "ko": "컨텍스트 크기"
  },
  "ui.five.hour.usage": {
    "en": "5-hour usage",
    "ko": "5시간 사용량"
  },
  "ui.five.hour.remaining": {
    "en": "5-hour remaining",
    "ko": "남은 5시간 사용량"
  },
  "ui.latest.reported.usage.percentage.of.the.5.hour.account.limit.if.available": {
    "en": "Latest reported usage percentage of the 5-hour account limit, if available",
    "ko": "제공되는 경우 최근 보고된 계정의 5시간 한도 사용 비율"
  },
  "ui.100.minus.five.hour.usage.an.absolute.token.count.is.not.provided": {
    "en": "100% minus 5-hour usage; an absolute token count is not provided",
    "ko": "100%에서 5시간 사용량을 뺀 값이며, 절대 토큰 수는 제공되지 않습니다"
  },
  "ui.weekly.usage": {
    "en": "Weekly usage",
    "ko": "주간 사용량"
  },
  "ui.weekly.remaining": {
    "en": "Weekly remaining",
    "ko": "남은 주간 사용량"
  },
  "ui.performer.view.only": {"en": "Helper chats are view-only. Ask the owner to change this work.", "ko": "보조자 채팅은 보기 전용입니다. 작업을 바꾸려면 담당자에게 말씀해 주십시오."},
  "card.domainChange": {"en": "Domain label: move this task's helper to another domain", "ko": "도메인 라벨: 이 작업의 보조자를 다른 도메인으로 옮깁니다"},
  "card.domainNew": {"en": "New domain…", "ko": "새 도메인…"},
  "card.domainRecorded": {"en": "Recorded as {0}", "ko": "기록된 이름: {0}"},
  "ui.usage": {
    "en": "Usage",
    "ko": "사용량"
  },
  "ui.five.hour.reset": {
    "en": "5-hour reset",
    "ko": "5시간 갱신 시각"
  },
  "ui.five.hour.reset.description": {
    "en": "When the 5-hour account limit next refills, as last reported by the provider, if available",
    "ko": "제공되는 경우 공급자가 최근 보고한 계정 5시간 한도의 다음 갱신 시각"
  },
  "ui.weekly.reset": {
    "en": "Weekly reset",
    "ko": "주간 갱신 시각"
  },
  "ui.weekly.reset.description": {
    "en": "When the 7-day account limit next refills, as last reported by the provider, if available",
    "ko": "제공되는 경우 공급자가 최근 보고한 계정 7일 한도의 다음 갱신 시각"
  },
  "ui.total.agent.calls": {
    "en": "Total agent calls",
    "ko": "전체 에이전트 호출"
  },
  "ui.goal.status": {
    "en": "Goal status",
    "ko": "목표 상태"
  },
  "ui.goal.tokens.used": {
    "en": "Goal tokens used",
    "ko": "목표 사용 토큰"
  },
  "ui.goal.time.used": {
    "en": "Goal time used",
    "ko": "목표 사용 시간"
  },
  "ui.goal.token.budget": {
    "en": "Goal token budget",
    "ko": "목표 토큰 예산"
  },
  "ui.fast.mode.on": {
    "en": "Fast mode on",
    "ko": "빠른 모드 켜짐"
  },
  "ui.fast.mode.off": {
    "en": "Fast mode off",
    "ko": "빠른 모드 꺼짐"
  },
  "ui.stop": {
    "en": "Stop",
    "ko": "중지"
  },
  "ui.send": {
    "en": "Send",
    "ko": "보내기"
  },
  "ui.close": {
    "en": "Close",
    "ko": "닫기"
  },
  "ui.medium": {
    "en": "MEDIUM",
    "ko": "보통"
  },
  "ui.low": {
    "en": "LOW",
    "ko": "낮음"
  },
  "ui.high": {
    "en": "HIGH",
    "ko": "높음"
  },
  "ui.xhigh": {
    "en": "XHIGH",
    "ko": "매우 높음"
  },
  "ui.none": {
    "en": "NONE",
    "ko": "없음"
  },
  "ui.orchestrate": {"en": "Delegate", "ko": "위임"},
  "ui.orchestrate.mode": {"en": "Delegation", "ko": "위임"},
  "ui.mode.performer": {"en": "Helper", "ko": "보조자"},
  "ui.mode.direct": {"en": "Owner", "ko": "담당자"},
  "ui.mode.performer.note": { "en": "Carries out delegated work", "ko": "맡긴 작업을 실행" },
  "ui.work.isolation": {
    "en": "Isolation",
    "ko": "작업 격리"
  },
  "ui.work.isolation.on": {
    "en": "Work isolation on · Delegated work runs in its own worktree and merges automatically · Click to turn off",
    "ko": "작업 격리 켜짐 · 위임 작업을 별도 워크트리에서 실행하고 자동 병합 · 클릭하면 끔"
  },
  "ui.work.isolation.off": {
    "en": "Work isolation off · Delegated work uses the shared checkout · Click to turn on",
    "ko": "작업 격리 꺼짐 · 위임 작업이 공유 체크아웃을 사용 · 클릭하면 켬"
  },
  "ui.work.isolation.unavailable": {
    "en": "Work isolation is unavailable with the installed runtime",
    "ko": "설치된 런타임은 작업 격리를 지원하지 않음"
  },
  "ui.fast": {
    "en": "Fast",
    "ko": "빠른 모드"
  },
  "ui.scroll": {
    "en": "Scroll",
    "ko": "스크롤"
  },
  "ui.ask.agent.factory": {
    "en": "Describe a task or ask a question",
    "ko": "맡길 일이나 질문을 적어 주세요"
  },
  "ui.message.to.main.agent": {"en": "Message to owner", "ko": "담당자에 보낼 메시지"},
  "ui.send.enter": {
    "en": "Send (Enter)",
    "ko": "보내기 (Enter)"
  },
  "ui.stop.current.run": {
    "en": "Stop current run",
    "ko": "현재 실행 중지"
  },
  "ui.user.questions": {
    "en": "Sent messages",
    "ko": "보낸 메시지"
  },
  "ui.jump.to.latest.message": {
    "en": "Jump to latest message",
    "ko": "최신 메시지로 이동"
  },
  "ui.following.latest.messages": {
    "en": "Following latest messages",
    "ko": "최신 메시지를 따라가는 중"
  },
  "ui.auto.scroll.on.click.to.turn.off": {
    "en": "Auto-scroll ON · Click to turn off",
    "ko": "자동 스크롤 켜짐 · 클릭하여 끄기"
  },
  "ui.migration": { "en": "Document migration", "ko": "문서 마이그레이션" },
  "ui.lessons": { "en": "Lessons learned to rules", "ko": "교훈 수집 및 규칙화" },
  "ui.contract": { "en": "Contract", "ko": "계약" },
  "preset.name.required": {"en": "A set name is required.", "ko": "세트 이름을 입력해 주세요."},
  "preset.duplicate": {"en": "A set with this name already exists. Use a different name.", "ko": "같은 이름의 세트가 있습니다. 다른 이름을 입력해 주세요."},
  "preset.missing": {"en": "The selected set no longer exists.", "ko": "선택한 세트를 찾을 수 없습니다."},
  "preset.invalid": {"en": "Invalid agent set", "ko": "세트의 설정 값이 올바르지 않습니다."},
  "preset.delete": {"en":"Delete", "ko":"삭제"},
  "preset.rename": {"en":"Rename set", "ko":"세트 이름 변경"},
  "preset.rename.name": {"en":"Set name", "ko":"세트 이름"},
  "preset.new": {"en": "Duplicate set", "ko": "세트 복제"},
  "preset.save.short": {"en": "Save", "ko": "저장"},
  "preset.saved": {"en": "Saved sets", "ko": "저장된 세트"},
  "preset.name": {"en": "New set name", "ko": "새 세트 이름"},
  "preset.choose": {"en": "Choose a set", "ko": "세트 선택"},
  "ui.pipeline": { "en": "Create deployment pipeline", "ko": "배포 파이프라인 생성" },
  "ui.task.workflow": {
    "en": "Task workflow",
    "ko": "작업 흐름"
  },
  "ui.goal": {
    "en": "Goal",
    "ko": "목표"
  },
  "ui.interview": {
    "en": "Interview",
    "ko": "인터뷰"
  },
  "ui.planning": {
    "en": "Planning",
    "ko": "기획"
  },
  "ui.design": {
    "en": "Design",
    "ko": "설계"
  },
  "ui.plan": {
    "en": "Plan",
    "ko": "계획"
  },
  "ui.plan.work": {
    "en": "Plan · Work",
    "ko": "계획 · 작업"
  },
  "ui.work.verification": {
    "en": "Work · Verification",
    "ko": "작업 · 검증"
  },
  "ui.plan.work.verification": {
    "en": "Plan · Work · Verification",
    "ko": "계획 · 작업 · 검증"
  },
  "ui.current.running.queued.or.decision.status": {
    "en": "Current running, queued, or decision status",
    "ko": "현재 실행·대기·결정 상태"
  },
  "ui.number.of.main.agent.work.and.verification.agents": {"en": "Number of the owner's work and verification agents", "ko": "담당자의 작업·검증 에이전트 수"},
  "ui.current.project.branch.or.when.unknown": {
    "en": "Current project branch, or — when unknown",
    "ko": "현재 프로젝트 브랜치이며, 알 수 없으면 —로 표시합니다"
  },
  "ui.remaining.percentage.of.the.content.window.unavailable.without.usage.or.window.size": {
    "en": "Remaining percentage of the Content window; unavailable without usage or window size",
    "ko": "남은 컨텍스트 비율이며, 사용량이나 크기를 모르면 제공되지 않습니다"
  },
  "ui.number.of.messages.waiting.to.send.in.this.chat": {
    "en": "Number of messages waiting to send in this chat",
    "ko": "현재 채팅에서 전송 대기 중인 메시지 수"
  },
  "ui.current.chat.tab.name": {
    "en": "Current chat tab name",
    "ko": "현재 채팅 탭 이름"
  },
  "ui.main.work.or.verification.role": {"en": "Owner, work, or verification role", "ko": "담당자·작업·검증 역할"},
  "ui.time.observed.for.the.current.run.in.this.view.shown.only.while.running": {
    "en": "Time observed for the current run in this view; shown only while running",
    "ko": "현재 화면에서 관찰한 실행 시간이며, 실행 중에만 표시합니다"
  },
  "ui.current.runtime.connection.status": {
    "en": "Current runtime connection status",
    "ko": "현재 런타임 연결 상태"
  },
  "ui.selection.for.the.next.message.may.differ.from.the.actual.server.model": {
    "en": "Selection for the next message; may differ from the actual server model",
    "ko": "다음 메시지에 사용할 선택이며, 실제 서버 모델과 다를 수 있습니다"
  },
  "ui.selection.for.the.next.message": {
    "en": "Selection for the next message",
    "ko": "다음 메시지에 사용할 선택"
  },
  "ui.fast.selection.for.the.next.message.subject.to.support": {
    "en": "Fast selection for the next message, subject to support",
    "ko": "지원되는 경우 다음 메시지에 빠른 모드를 적용합니다"
  },
  "ui.task.mode.for.the.next.main.agent.message": {"en": "Task mode for the next owner message", "ko": "다음 담당자 메시지의 작업 모드"},
  "ui.permission.settings.reported.by.the.current.host": {
    "en": "Permission settings reported by the current host",
    "ko": "현재 호스트가 보고한 권한 설정"
  },
  "ui.current.content.tokens.used.input.tokens.for.the.latest.turn.not.cumulative.usage": {
    "en": "Current Content tokens used; input tokens for the latest turn, not cumulative usage",
    "ko": "현재 사용한 컨텍스트 토큰으로, 누적 사용량이 아닌 최근 턴의 입력 토큰입니다"
  },
  "ui.content.window.size.minus.current.tokens.used.with.a.minimum.of.0": {
    "en": "Content window size minus current tokens used, with a minimum of 0",
    "ko": "컨텍스트 크기에서 현재 사용 토큰을 뺀 값으로, 최솟값은 0입니다"
  },
  "ui.current.usage.as.a.percentage.of.the.content.window": {
    "en": "Current usage as a percentage of the Content window",
    "ko": "컨텍스트 크기 대비 현재 사용 비율"
  },
  "ui.model.content.window.size.reported.by.the.runtime": {
    "en": "Model Content window size reported by the runtime",
    "ko": "런타임이 보고한 모델 컨텍스트 크기"
  },
  "ui.latest.reported.usage.percentage.of.the.7.day.account.limit.if.available": {
    "en": "Latest reported usage percentage of the 7-day account limit, if available",
    "ko": "제공되는 경우 최근 보고된 계정의 7일 한도 사용 비율"
  },
  "ui.100.minus.weekly.usage.an.absolute.token.count.is.not.provided": {
    "en": "100% minus Weekly usage; an absolute token count is not provided",
    "ko": "100%에서 주간 사용량을 뺀 값이며, 절대 토큰 수는 제공되지 않습니다"
  },
  "ui.number.of.work.and.verification.agents.called.by.main.agent": {"en": "Number of work and verification agents called by the owner", "ko": "담당자가 호출한 작업·검증 에이전트 수"},
  "ui.main.agent.goal.setting.and.latest.reported.goal.status": {"en": "Owner Goal setting and latest reported goal status", "ko": "담당자의 목표 설정과 최근 보고된 목표 상태"},
  "ui.cumulative.tokens.used.as.reported.by.the.goal": {
    "en": "Cumulative tokens used as reported by the goal",
    "ko": "목표에서 보고된 누적 사용 토큰"
  },
  "ui.cumulative.time.used.as.reported.by.the.goal": {
    "en": "Cumulative time used as reported by the goal",
    "ko": "목표에서 보고된 누적 사용 시간"
  },
  "ui.token.budget.assigned.to.the.goal.if.available": {
    "en": "Token budget assigned to the goal, if available",
    "ko": "제공되는 경우 목표에 할당된 토큰 예산"
  },
  "ui.direct": {
    "en": "Direct",
    "ko": "직접"
  },
  "ui.main.agent": {"en": "Owner", "ko": "담당자"},
  "ui.main.agent.chat": {"en": "Owner chat", "ko": "담당자 채팅"},
  "ui.conversation": {
    "en": "Conversation",
    "ko": "대화"
  },
  "ui.timeline.announce.answer": {"en": "New answer: {0}", "ko": "새 답변: {0}"},
  "ui.timeline.announce.failed": {"en": "Failed: {0}", "ko": "실패: {0}"},
  "ui.compose.message": {
    "en": "Compose message",
    "ko": "메시지 작성"
  },
  "ui.drop.files.or.folders.to.attach": {
    "en": "Drop files or folders to attach",
    "ko": "파일 또는 폴더를 끌어 놓아 첨부하세요"
  },
  "ui.attachments": {
    "en": "Attachments",
    "ko": "첨부"
  },
  "ui.main.agent.sessions": {"en": "Owner sessions", "ko": "담당자 세션"},
  "ui.pause": {
    "en": "Pause",
    "ko": "일시 중지"
  },
  "ui.resume": {
    "en": "Resume",
    "ko": "재개"
  },
  "ui.cancel": {
    "en": "Cancel",
    "ko": "취소"
  },
  "ui.called.work.and.verification.agents": {
    "en": "Called work and verification agents",
    "ko": "호출된 작업 및 검증 에이전트"
  },
  "ui.agent.status": {
    "en": "Agent status",
    "ko": "에이전트 상태"
  },
  "ui.starting.main.agent": {"en": "Starting owner", "ko": "담당자 시작 중"},
  "ui.main.agent.running": {"en": "Owner running", "ko": "담당자 실행 중"},
  "ui.attachments.c53076": {
    "en": "Attachments: ",
    "ko": "첨부: "
  },
  "ui.enter.what.you.want.help.with.include.the.target.and.desired.result.for.example.fix.the.login.error.in.this.file": {
    "en": "Enter what you want help with. Include the target and desired result, for example: ‘Fix the login error in this file.’",
    "ko": "도움이 필요한 내용을 입력하세요. 대상과 원하는 결과를 포함해 주세요. 예: ‘이 파일의 로그인 오류를 수정해 주세요.’"
  },
  "ui.describe.the.goal.you.want.to.achieve.for.example.make.the.attached.page.usable.on.mobile": {
    "en": "Describe the goal you want to achieve, for example: ‘Make the attached page usable on mobile.’",
    "ko": "달성하려는 목표를 설명해 주세요. 예: ‘첨부한 페이지를 모바일에서 사용할 수 있게 해 주세요.’"
  },
  "ui.preparing.image.attachments.please.send.again.shortly": {
    "en": "Preparing attachments. Please send again shortly.",
    "ko": "첨부를 준비하고 있습니다. 잠시 후 다시 보내 주세요."
  },
  "ui.the.run.was.cancelled": {
    "en": "The run was cancelled.",
    "ko": "실행이 취소되었습니다."
  },
  "ui.invalid.image": {
    "en": "invalid image",
    "ko": "유효하지 않은 이미지"
  },
  "ui.image.read.failed": {
    "en": "image read failed",
    "ko": "이미지 읽기 실패"
  },
  "decision.approval.message.scoped": {
    "en": "Proceed only with the following decision request from the response directly above (run {0}), within the scope and conditions it proposed.\nApproves: “{1}”\n{2}",
    "ko": "바로 위 응답(run {0})의 다음 결정 요청에 한해, 그 응답에서 제안한 범위와 조건대로 진행하세요.\n승인 대상: “{1}”\n{2}"
  },
  "decision.approval.message.unscoped": {
    "en": "Proceed within the scope and conditions proposed in the response directly above (run {0}).\n{1}",
    "ko": "바로 위 응답(run {0})에서 제안한 범위와 조건대로 진행하세요.\n{1}"
  },
  "decision.approval.message.scope": {
    "en": "Work not stated in the response and irreversible operations (git checkout·restore·reset·clean, force push, file deletion, etc.) are not included in this approval.",
    "ko": "응답에 명시되지 않은 작업과 되돌릴 수 없는 작업(git checkout·restore·reset·clean, 강제 푸시, 파일 삭제 등)은 이 승인에 포함되지 않습니다."
  },
  "ui.this.proposal.includes.irreversible.operations.reply.directly.naming.the.operations.to.approve": {
    "en": "This proposal includes irreversible operations. To proceed, reply and name the operations you approve.",
    "ko": "이 제안에는 되돌릴 수 없는 작업이 있습니다. 진행하려면 승인할 작업을 답변에 직접 적어 주세요."
  },
  "ui.check.execution.environment": {
    "en": "Check execution environment",
    "ko": "실행 환경 확인"
  },
  "ui.check.supported.features": {
    "en": "Check supported features",
    "ko": "지원 기능 확인"
  },
  "ui.submit.task": {
    "en": "Submit task",
    "ko": "작업 제출"
  },
  "ui.send.follow.up": {
    "en": "Send follow-up",
    "ko": "후속 메시지 보내기"
  },
  "ui.check.task.status": {
    "en": "Check task status",
    "ko": "작업 상태 확인"
  },
  "ui.read.task.result": {
    "en": "Read task result",
    "ko": "작업 결과 읽기"
  },
  "ui.start.task": {
    "en": "Request task",
    "ko": "작업 요청"
  },
  "ui.plan.work.agent": {
    "en": "Plan · Work agent",
    "ko": "계획 · 작업 에이전트"
  },
  "ui.verification.agent": {
    "en": "Helper · Verify",
    "ko": "보조자 · 검증"
  },
  "ui.work.agent": {
    "en": "Work agent",
    "ko": "작업 에이전트"
  },
  "ui.in.progress": {
    "en": "In progress",
    "ko": "진행 중"
  },
  "ui.runtime.error": {
    "en": "Runtime error",
    "ko": "런타임 오류"
  },
  "ui.no.separate.verification.requested": {
    "en": " · No separate verification requested",
    "ko": " · 별도 검증 요청 없음"
  },
  "ui.submit.run": {
    "en": "Submit run",
    "ko": "실행 제출"
  },
  "ui.start.work": {
    "en": "Request work",
    "ko": "작업 요청"
  },
  "ui.check.status": {
    "en": "Check status",
    "ko": "상태 확인"
  },
  "ui.get.result": {
    "en": "Get result",
    "ko": "결과 가져오기"
  },
  "ui.get.updates": {
    "en": "Get updates",
    "ko": "업데이트 가져오기"
  },
  "ui.reconcile.work": {
    "en": "Reconcile work",
    "ko": "작업 상태 조정"
  },
  "ui.recover.run": {
    "en": "Recover run",
    "ko": "실행 복구"
  },
  "ui.skip.verification": {
    "en": "Skip verification",
    "ko": "검증 생략"
  },
  "ui.check.run": {
    "en": "Check run",
    "ko": "실행 확인"
  },
  "ui.failed": {
    "en": " failed",
    "ko": " 실패"
  },
  "ui.in.progress.3d921e": {
    "en": " in progress",
    "ko": " 진행 중"
  },
  "ui.acceptance.unconfirmed": {
    "en": " · Acceptance unconfirmed",
    "ko": " · 접수 미확인"
  },
  "ui.processed": {
    "en": " processed",
    "ko": " 처리됨"
  },
  "ui.open.chat": {
    "en": "Open chat",
    "ko": "채팅 열기"
  },
  "ui.command.and.run.history": {
    "en": "Command and run history · ",
    "ko": "명령 및 실행 기록 · "
  },
  "ui.plan.work.f294a9": {
    "en": "Plan → Work",
    "ko": "계획 → 작업"
  },
  "ui.work.verification.6a0009": {
    "en": "Work → Verification",
    "ko": "작업 → 검증"
  },
  "ui.plan.work.verification.d02a66": {
    "en": "Plan → Work → Verification",
    "ko": "계획 → 작업 → 검증"
  },
  "ui.submission.method": {
    "en": "Submission method",
    "ko": "전송 방식"
  },
  "ui.paused.jump.to.the.bottom.to.resume": {
    "en": "Paused · Jump to the bottom to resume",
    "ko": "일시 중지됨 · 맨 아래로 이동하여 재개"
  },
  "ui.auto.scroll.on": {
    "en": "Auto-scroll ON · ",
    "ko": "자동 스크롤 켜짐 · "
  },
  "ui.click.to.turn.off": {
    "en": " · Click to turn off",
    "ko": " · 클릭하여 끄기"
  },
  "ui.auto.scroll.off.click.to.jump.to.the.latest.content.and.turn.on": {
    "en": "Auto-scroll OFF · Click to jump to the latest content and turn on",
    "ko": "자동 스크롤 꺼짐 · 클릭하여 최신 내용으로 이동하고 켜기"
  },
  "ui.succeeded": {
    "en": "Succeeded",
    "ko": "성공"
  },
  "ui.failed.09fef5": {
    "en": "Failed",
    "ko": "실패"
  },
  "ui.failed.0f4f56": {
    "en": "Failed ",
    "ko": "실패: "
  },
  "ui.ran": {
    "en": "Command finished: ",
    "ko": "명령 실행 완료: "
  },
  "ui.running": {
    "en": "Running ",
    "ko": "실행 중: "
  },
  "ui.expand.full.command": {
    "en": "Expand full command",
    "ko": "전체 명령 펼치기"
  },
  "ui.collapse.command": {
    "en": "Collapse command",
    "ko": "명령 접기"
  },
  "ui.no.output": {
    "en": "(no output)",
    "ko": "(출력 없음)"
  },
  "ui.view.run.result": {
    "en": "View run result",
    "ko": "실행 결과 보기"
  },
  "ui.edited": {
    "en": "Edited ",
    "ko": "수정됨: "
  },
  "ui.view.git.diff": {
    "en": "View Git diff",
    "ko": "Git 변경 비교 보기"
  },
  "ui.composer.more": {
    "en": "More controls",
    "ko": "컨트롤 더 보기"
  },
  "ui.execution.identifiers": {
    "en": "Execution identifiers",
    "ko": "실행 식별자"
  },
  "ui.chat.with.session": {
    "en": " · Chat with session",
    "ko": " · 세션에서 채팅"
  },
  "ui.reserved.verification.agent": {
    "en": "Reserved Verification Agent",
    "ko": "예약된 보조자 · 검증"
  },
  "ui.copy": {
    "en": "Copy",
    "ko": "복사"
  },
  "ui.copy.fafe60": {
    "en": " · Copy",
    "ko": " · 복사"
  },
  "ui.working": {
    "en": "Working",
    "ko": "작업 중"
  },
  "ui.move.with.alt.left.right": {
    "en": " · Move with Alt+Left/Right",
    "ko": " · Alt+Left/Right로 이동"
  },
  "ui.settings.tabs.reorder": {
    "en": "Drag to reorder · Alt+Left/Right",
    "ko": "드래그로 순서 변경 · Alt+Left/Right"
  },
  "ui.active": {
    "en": " active",
    "ko": "개 실행 중"
  },
  "ui.called": {
    "en": " called",
    "ko": "개 호출됨"
  },
  "ui.preparing": {
    "en": "Preparing",
    "ko": "준비 중"
  },
  "ui.no.work.or.verification.agents.have.been.called.yet": {
    "en": "No work or verification agents have been called yet.",
    "ko": "아직 호출된 작업 또는 검증 에이전트가 없습니다."
  },
  "ui.no.user.questions.yet": {
    "en": "No sent messages yet.",
    "ko": "아직 보낸 메시지가 없습니다."
  },
  "ui.message.with.attachments": {
    "en": "Message with attachments",
    "ko": "첨부가 있는 메시지"
  },
  "ui.loading.sessions": {
    "en": "Loading sessions…",
    "ko": "세션을 불러오는 중…"
  },
  "ui.no.main.agent.sessions.to.load": {"en": "No owner sessions to load.", "ko": "불러올 담당자 세션이 없습니다."},
  "ui.getting.sleepy": {
    "en": "Getting sleepy",
    "ko": "졸리는 중"
  },
  "ui.sleeping": {
    "en": "Sleeping",
    "ko": "자는 중"
  },
  "ui.ready": {
    "en": "Ready",
    "ko": "준비됨"
  },
  "ui.waiting.for.your.reply": {
    "en": "Waiting for your reply",
    "ko": "답변 대기 중"
  },
  "ui.completed": {
    "en": "Completed",
    "ko": "완료"
  },
  "ui.needs.attention": {
    "en": "Needs attention",
    "ko": "확인 필요"
  },
  "ui.resting.runtime.offline": {
    "en": "Resting · Runtime offline",
    "ko": "쉬는 중 · 런타임 오프라인"
  },
  "ui.factory.bot.ready": {
    "en": "Factory Bot · Ready",
    "ko": "Factory Bot · 준비됨"
  },
  "ui.luna.none": {
    "en": " · Luna (none)",
    "ko": " · Luna (추론 없음)"
  },
  "ui.local.animation.luna.unavailable": {
    "en": " · Local animation (Luna unavailable)",
    "ko": " · 로컬 애니메이션 (Luna 사용 불가)"
  },
  "ui.active.agent.tasks": {
    "en": "Active agent tasks ",
    "ko": "실행 중인 에이전트 작업 "
  },
  "ui.total.calls": {
    "en": " · Total calls ",
    "ko": " · 전체 호출 "
  },
  "ui.agent.status.unavailable.click.to.refresh": {
    "en": "Agent status unavailable · Click to refresh",
    "ko": "에이전트 상태를 알 수 없음 · 클릭하여 새로고침"
  },
  "ui.loading.called.agents": {
    "en": "Loading called agents…",
    "ko": "호출된 에이전트를 불러오는 중…"
  },
  "ui.click.to.chat": {
    "en": " · Click to chat",
    "ko": " · 클릭하여 채팅"
  },
  "ui.queued": {
    "en": "Queued",
    "ko": "대기 중"
  },
  "ui.starting": {
    "en": "Starting",
    "ko": "시작 중"
  },
  "ui.running.73989d": {
    "en": "Running",
    "ko": "실행 중"
  },
  "ui.cancellation.requested": {"en": "Stop requested", "ko": "중단 요청 중"},
  "ui.cancellation.requested.note": {"en": "waiting for the run to confirm its end; finished work is not undone", "ko": "실행 종료 확인 대기 중이며 이미 완료된 작업은 되돌리지 않습니다"},
  "ui.status.helpers.working": {"en": "Helpers working: {0}", "ko": "보조자 {0}명 실행 중"},
  "ui.status.helpers": {"en": "Helpers: {0}", "ko": "보조자 {0}명"},
  "ui.status.helpers.question": {"en": "Helper questions: {0}", "ko": "보조자 질문 대기 {0}명"},
  "ui.status.helpers.failed": {"en": "Helpers failed: {0}", "ko": "보조자 실패 {0}명"},
  "ui.status.note.helpers.question": {"en": "Helpers waiting for your answer: {0}. Their questions are at the top of the helper list above the composer.", "ko": "보조자 {0}명이 사용자님 답을 기다립니다. 질문은 입력창 위 보조자 목록 맨 위에 있습니다."},
  "ui.status.note.helpers.failed": {"en": "Helpers that failed: {0}. The reasons are at the top of the helper list above the composer.", "ko": "보조자 {0}명이 실패했습니다. 이유는 입력창 위 보조자 목록 맨 위에 있습니다."},
  "helper.session.header": {"en": "Helper session", "ko": "보조자 세션"},
  "ui.status.queued": {"en": "Queued: {0}", "ko": "대기 메시지 {0}건"},
  "ui.status.note.running": {"en": "Running. New messages wait in the queue and run in turn.", "ko": "실행 중입니다. 새 메시지는 대기열에 들어가 차례로 실행됩니다."},
  "ui.status.note.failed": {"en": "The last run failed. The reason is in the error notice of the conversation. You can send a new message.", "ko": "마지막 실행이 실패했습니다. 이유는 대화의 오류 알림에 있습니다. 새 메시지는 바로 보낼 수 있습니다."},
  "ui.status.note.helpers": {"en": "The run has ended; helpers still working: {0}. You can send a new message.", "ko": "본 실행은 끝났고 보조자 {0}명이 일하고 있습니다. 새 메시지는 바로 보낼 수 있습니다."},
  "ui.status.note.queued": {"en": "Queued messages run in turn after the current run: {0}.", "ko": "대기 메시지 {0}건은 앞 실행이 끝나면 차례로 실행됩니다."},
  "ui.capture.summary": {"en": "This input: {0}", "ko": "이번 입력: {0}"},
  "ui.capture.direct": {"en": "Direct", "ko": "직접 실행"},
  "ui.capture.fast.on": {"en": "Fast on", "ko": "Fast 켜짐"},
  "ui.capture.fast.off": {"en": "Fast off", "ko": "Fast 꺼짐"},
  "ui.new.messages.jump": {"en": "{0} new · Jump to latest", "ko": "새 메시지 {0}개 · 최신으로 이동"},
  "ui.cancelling": {
    "en": "Cancelling",
    "ko": "취소 중"
  },
  "ui.cancelled": {
    "en": "Cancelled",
    "ko": "취소됨"
  },
  "ui.user.decision.required": {
    "en": "User decision required",
    "ko": "사용자 결정 필요"
  },
  "ui.status.unknown": {
    "en": "Status unknown",
    "ko": "상태를 알 수 없음"
  },
  "ui.status.shown": { "en": "Status bar", "ko": "상태바" },
  "ui.status.side.defaults": { "en": "Restore defaults", "ko": "기본값으로" },
  "ui.status.side.clear": { "en": "Clear all", "ko": "모두 해제" },
  "ui.earlier": {
    "en": "Earlier",
    "ko": "앞으로"
  },
  "ui.later": {
    "en": "Later",
    "ko": "뒤로"
  },
  "ui.move": {
    "en": " · Move",
    "ko": " · 이동"
  },
  "ui.active.a733b8": {
    "en": "Active",
    "ko": "활성"
  },
  "ui.paused": {
    "en": "Paused",
    "ko": "일시 중지됨"
  },
  "ui.awaiting.input": {
    "en": "Awaiting input",
    "ko": "입력 대기 중"
  },
  "ui.usage.limit": {
    "en": "Usage limit",
    "ko": "사용량 한도"
  },
  "ui.budget.limit": {
    "en": "Budget limit",
    "ko": "예산 한도"
  },
  "ui.done": {
    "en": "Done",
    "ko": "완료"
  },
  "ui.workspace": {
    "en": "Workspace",
    "ko": "작업 공간"
  },
  "ui.full.bypass": {
    "en": "Full · Bypass",
    "ko": "전체 접근 · 승인 생략"
  },
  "ui.idle": {
    "en": "Idle",
    "ko": "대기"
  },
  "ui.offline": {
    "en": "Offline",
    "ko": "오프라인"
  },
  "ui.verify": {
    "en": "Verify",
    "ko": "검증"
  },
  "ui.agents": {
    "en": "Agents —",
    "ko": "에이전트 —"
  },
  "ui.agents.main.only": {"en": "Agents: owner only", "ko": "에이전트: 담당자 전용"},
  "ui.calls": {
    "en": "Calls ",
    "ko": "호출 "
  },
  "ui.calls.main.only": {"en": "Calls: owner only", "ko": "호출: 담당자 전용"},
  "ui.ctx.window": {
    "en": "Ctx window ",
    "ko": "컨텍스트 크기 "
  },
  "ui.tokens": {
    "en": " tokens",
    "ko": " 토큰"
  },
  "ui.5h.used": {
    "en": "5h used ",
    "ko": "5시간 사용 "
  },
  "ui.5h.left": {
    "en": "5h left ",
    "ko": "5시간 잔여 "
  },
  "ui.wk.used": {
    "en": "Wk used ",
    "ko": "주간 사용 "
  },
  "ui.wk.left": {
    "en": "Wk left ",
    "ko": "주간 잔여 "
  },
  "ui.5h.reset": {
    "en": "5h resets ",
    "ko": "5시간 갱신 "
  },
  "ui.wk.reset": {
    "en": "Wk resets ",
    "ko": "주간 갱신 "
  },
  "ui.reset.elapsed": {
    "en": "passed",
    "ko": "지남"
  },
  "ui.elapsed": {
    "en": "Elapsed ",
    "ko": "경과 "
  },
  "ui.elapsed.54e60c": {
    "en": "Elapsed —",
    "ko": "경과 —"
  },
  "ui.queue": {
    "en": "Queue ",
    "ko": "대기 "
  },
  "ui.runtime.online": {
    "en": "Runtime online",
    "ko": "런타임 온라인"
  },
  "ui.runtime.offline": {
    "en": "Runtime offline",
    "ko": "런타임 오프라인"
  },
  "ui.model.b32422": {
    "en": "Model ",
    "ko": "모델 "
  },
  "ui.unknown": {
    "en": "Unknown",
    "ko": "알 수 없음"
  },
  "ui.reasoning.529e9c": {
    "en": "Reasoning ",
    "ko": "추론 "
  },
  "ui.fast.314aef": {
    "en": "Fast ",
    "ko": "빠른 모드 "
  },
  "ui.on": {
    "en": "On",
    "ko": "켜짐"
  },
  "ui.off": {
    "en": "Off",
    "ko": "꺼짐"
  },
  "ui.task": {
    "en": "Task ",
    "ko": "작업 "
  },
  "ui.task.main.only": {"en": "Task: owner only", "ko": "작업: 담당자 전용"},
  "ui.perms": {
    "en": "Perms ",
    "ko": "권한 "
  },
  "ui.goal.main.only": {"en": "Goal: owner only", "ko": "목표: 담당자 전용"},
  "ui.goal.0c4444": {
    "en": "Goal —",
    "ko": "목표 —"
  },
  "ui.goal.8c9d70": {
    "en": "Goal ",
    "ko": "목표 "
  },
  "ui.goal.used": {
    "en": "Goal used ",
    "ko": "목표 사용 "
  },
  "ui.goal.budget": {
    "en": "Goal budget ",
    "ko": "목표 예산 "
  },
  "ui.goal.time": {
    "en": "Goal time ",
    "ko": "목표 시간 "
  },
  "ui.items": {
    "en": " items",
    "ko": "개"
  },
  "ui.send.queued.messages.as.the.answer.now": {
    "en": "Send queued messages as the answer now",
    "ko": "대기 메시지를 답변으로 지금 보내기"
  },
  "ui.queue.answer.unavailable": {
    "en": "No queued messages are waiting for a decision right now.",
    "ko": "지금 결정을 기다리는 대기 메시지가 없습니다."
  },
  "ui.queued.messages.answer.the.background.report.question": {
    "en": "A background report asked a question; the queued messages are sent as its answer.",
    "ko": "배경 보고가 질문으로 끝나 대기 메시지를 그 답변으로 보냅니다."
  },
  "ui.add.message.to.queue": {
    "en": "Add message to queue",
    "ko": "메시지를 대기열에 추가"
  },
  "ui.add.to.queue.enter": {
    "en": "Add to queue (Enter)",
    "ko": "대기열에 추가 (Enter)"
  },
  "ui.stop.current.run.esc": {
    "en": "Stop current run (Esc)",
    "ko": "현재 실행 중지 (Esc)"
  },
  "ui.ultra.max.reasoning.effort": {
    "en": "Ultra · max reasoning effort",
    "ko": "Ultra · 최대 추론 수준"
  },
  "ui.clear.conversation": {
    "en": "Clear conversation",
    "ko": "대화 초기화"
  },
  "ui.use.the.host.permission.policy": {
    "en": "Use the host permission policy.",
    "ko": "호스트 권한 정책을 사용합니다."
  },
  "ui.ctx.left": {
    "en": "Ctx left —",
    "ko": "컨텍스트 잔여 —"
  },
  "ui.ctx.left.350cbf": {
    "en": "Ctx left ",
    "ko": "컨텍스트 잔여 "
  },
  "ui.ctx.used": {
    "en": "Ctx used ",
    "ko": "컨텍스트 사용 "
  },
  "ui.ctx.left.tokens": {
    "en": "Ctx left — tokens",
    "ko": "컨텍스트 잔여 — 토큰"
  },
  "ui.max": {
    "en": "max",
    "ko": "최대"
  },
  "ui.loading.animation.samples": {
    "en": "Loading Animation Samples",
    "ko": "로딩 애니메이션 예시"
  },
  "ui.loading.animations": {
    "en": "Loading Animations",
    "ko": "로딩 애니메이션"
  },
  "ui.compare.six.options.at.the.size.and.theme.used.by.the.run.status.bar": {
    "en": "Compare six options at the size and theme used by the run status bar.",
    "ko": "실행 상태바의 크기와 테마에서 여섯 가지 방식을 비교합니다."
  },
  "ui.animation.controls": {
    "en": "Animation controls",
    "ko": "애니메이션 제어"
  },
  "ui.replay": {
    "en": "Replay",
    "ko": "다시 재생"
  },
  "ui.loading.animation.options": {
    "en": "Loading animation options",
    "ko": "로딩 애니메이션 선택지"
  },
  "ui.text.shimmer": {
    "en": "Text shimmer",
    "ko": "텍스트 반짝임"
  },
  "ui.current": {
    "en": "Current",
    "ko": "현재"
  },
  "ui.a.highlight.moves.across.the.status.text.for.a.subtle.information.focused.effect": {
    "en": "A highlight moves across the status text for a subtle, information-focused effect.",
    "ko": "상태 텍스트를 따라 은은한 강조 효과가 이동합니다."
  },
  "ui.text.shimmer.loading.animation": {
    "en": "Text shimmer loading animation",
    "ko": "텍스트 반짝임 로딩 애니메이션"
  },
  "ui.verifying.work.results": {
    "en": "Verifying work results",
    "ko": "수행 결과 검증 중"
  },
  "ui.work.2.verification.1": {
    "en": "Work 2 · Verification 1",
    "ko": "작업 2 · 검증 1"
  },
  "ui.18s": {
    "en": "18s",
    "ko": "18초"
  },
  "ui.soft.pulse": {
    "en": "Soft pulse",
    "ko": "부드러운 맥박"
  },
  "ui.a.small.dot.gently.pulses.keeping.long.running.work.easy.on.the.eyes": {
    "en": "A small dot gently pulses, keeping long-running work easy on the eyes.",
    "ko": "작은 점이 부드럽게 깜박여 긴 작업 중에도 눈이 편안합니다."
  },
  "ui.soft.pulse.loading.animation": {
    "en": "Soft pulse loading animation",
    "ko": "부드러운 맥박 로딩 애니메이션"
  },
  "ui.orbit": {
    "en": "Orbit",
    "ko": "궤도"
  },
  "ui.small.particles.orbit.the.center.to.show.that.the.agent.is.still.working": {
    "en": "Small particles orbit the center to show that the agent is still working.",
    "ko": "작은 입자가 중심을 돌며 에이전트의 작업 진행을 표시합니다."
  },
  "ui.orbit.loading.animation": {
    "en": "Orbit loading animation",
    "ko": "궤도 로딩 애니메이션"
  },
  "ui.thinking.dots": {
    "en": "Thinking dots",
    "ko": "생각하는 점"
  },
  "ui.three.dots.rise.in.sequence.for.a.familiar.conversational.effect": {
    "en": "Three dots rise in sequence for a familiar conversational effect.",
    "ko": "세 개의 점이 차례로 올라가며 익숙한 대화 효과를 냅니다."
  },
  "ui.thinking.dots.loading.animation": {
    "en": "Thinking dots loading animation",
    "ko": "생각하는 점 로딩 애니메이션"
  },
  "ui.signal": {
    "en": "Signal",
    "ko": "신호"
  },
  "ui.short.bars.rise.and.fall.suggesting.multiple.agents.working.in.parallel": {
    "en": "Short bars rise and fall, suggesting multiple agents working in parallel.",
    "ko": "짧은 막대가 오르내리며 여러 에이전트의 동시 작업을 나타냅니다."
  },
  "ui.signal.loading.animation": {
    "en": "Signal loading animation",
    "ko": "신호 로딩 애니메이션"
  },
  "ui.progress.track": {
    "en": "Progress track",
    "ko": "진행 트랙"
  },
  "ui.a.highlight.moves.along.the.bottom.to.show.progress.across.the.run.area": {
    "en": "A highlight moves along the bottom to show progress across the run area.",
    "ko": "하단을 따라 강조 효과가 이동하며 실행 진행을 표시합니다."
  },
  "ui.progress.track.loading.animation": {
    "en": "Progress track loading animation",
    "ko": "진행 트랙 로딩 애니메이션"
  },
  "ui.animations.appear.still.when.reduced.motion.is.enabled.in.your.system.settings": {
    "en": "Animations appear still when reduced motion is enabled in your system settings.",
    "ko": "시스템에서 동작 줄이기를 켜면 애니메이션이 정지합니다."
  },
  "ui.select.the.main.agent.chat.tab.to.rename.first": {"en": "Select the owner chat tab to rename first.", "ko": "먼저 이름을 변경할 담당자 채팅 탭을 선택하세요."},
  "ui.rename.main.agent": {"en": "Rename owner", "ko": "담당자 이름 변경"},
  "ui.enter.the.name.to.display.on.this.chat.tab": {
    "en": "Enter the name to display on this chat tab.",
    "ko": "이 채팅 탭에 표시할 이름을 입력하세요."
  },
  "ui.enter.a.name": {
    "en": "Enter a name.",
    "ko": "이름을 입력하세요."
  },
  "ui.the.name.must.be.no.more.than.80.characters": {
    "en": "The name must be no more than 80 characters.",
    "ko": "이름은 80자 이하여야 합니다."
  },
  "ui.enter.no.more.than.80.characters": {
    "en": "Enter no more than 80 characters.",
    "ko": "80자 이하로 입력하세요."
  },
  "ui.select.the.main.agent.chat.tab.to.clear.first": {"en": "Select the owner chat tab to clear first.", "ko": "먼저 초기화할 담당자 채팅 탭을 선택하세요."},
  "ui.received.an.invalid.message.from.the.chat.view": {
    "en": "The chat screen request could not be processed. See the Extension Host log for details.",
    "ko": "채팅 화면의 동작 요청을 처리하지 못했습니다. 자세한 내용은 Extension Host 로그를 확인해 주세요."
  },
  "ui.queue.resume.failed": {
    "en": "Could not resume queued messages. See the Extension Host log for details, then try again.",
    "ko": "대기 메시지 재개 요청을 처리하지 못했습니다. Extension Host 로그를 확인한 후 다시 시도해 주세요."
  },
  "ui.unable.to.check.the.active.run.0": {
    "en": "Unable to check the active run: {0}",
    "ko": "진행 중인 실행을 확인할 수 없습니다: {0}"
  },
  "ui.this.request.has.already.been.answered.or.has.expired.reply.directly.in.the.current.conversation": {
    "en": "This request has already been answered or has expired. Reply directly in the current conversation.",
    "ko": "이미 응답했거나 만료된 요청입니다. 현재 대화에 직접 답변하세요."
  },
  "ui.another.session.is.loading": {
    "en": "Another session is loading.",
    "ko": "다른 세션을 불러오고 있습니다."
  },
  "ui.unable.to.open.the.link.0": {
    "en": "Unable to open the link: {0}",
    "ko": "링크를 열 수 없습니다: {0}"
  },
  "ui.unable.to.find.the.work.or.verification.session.called.by.main.agent": {"en": "Unable to find the work or verification session called by the owner.", "ko": "담당자가 호출한 작업 또는 검증 세션을 찾을 수 없습니다."},
  "ui.other.main.agent.sessions.can.only.be.loaded.from.a.main.agent.panel": {"en": "Other owner sessions can only be loaded from an owner panel.", "ko": "다른 담당자 세션은 담당자 패널에서만 불러올 수 있습니다."},
  "ui.load.another.session.after.the.current.run.finishes": {
    "en": "Load another session after the current run finishes.",
    "ko": "현재 실행이 끝난 후 다른 세션을 불러오세요."
  },
  "ui.the.selected.main.agent.session.was.not.found.in.the.current.project": {"en": "The selected owner session was not found in the current project.", "ko": "현재 프로젝트에서 선택한 담당자 세션을 찾을 수 없습니다."},
  "ui.started.a.new.conversation.historical.run.records.were.retained": {
    "en": "Started a new conversation. Historical run records were retained.",
    "ko": "새 대화를 시작했습니다. 이전 실행 기록은 유지되었습니다."
  },
  "ui.unable.to.clear.the.conversation.0": {
    "en": "Unable to clear the conversation: {0}",
    "ko": "대화를 초기화할 수 없습니다: {0}"
  },
  "chat.session.missing.0": {
    "en": "This chat's session {0} is no longer in the runtime records, so its history cannot be restored. The conversation still shown here is kept; your next message starts a new session.",
    "ko": "이 채팅의 세션 {0}이(가) 런타임 기록에 없어 기록을 복원할 수 없습니다. 화면에 남은 대화는 그대로 두었고, 다음 메시지는 새 세션에서 시작합니다."
  },
  "ui.unable.to.connect.to.the.runtime.queued.messages.have.been.preserved": {
    "en": "Unable to connect to the runtime. Queued messages have been preserved.",
    "ko": "런타임에 연결할 수 없습니다. 대기 메시지는 보존되었습니다."
  },
  "ui.unable.to.locate.the.original.image.attachment.0": {
    "en": "Unable to locate the original image attachment: {0}",
    "ko": "첨부 이미지 원본을 찾을 수 없습니다: {0}"
  },
  "ui.unsupported.image.attachment.0": {
    "en": "Unsupported image attachment: {0}",
    "ko": "지원하지 않는 이미지 첨부입니다: {0}"
  },
  "ui.attach.files.to.chat": {
    "en": "Attach files to chat",
    "ko": "채팅에 파일 첨부"
  },
  "ui.attach.to.chat": {
    "en": "Attach to chat",
    "ko": "채팅에 첨부"
  },
  "ui.unable.to.prepare.attachments.0": {
    "en": "Unable to prepare attachments: {0}",
    "ko": "첨부를 준비할 수 없습니다: {0}"
  },
  "ui.excluded.0.images.due.to.attachment.limits.up.to.8.images.10.mib.each.20.mib.total": {
    "en": "Excluded {0} images due to attachment limits (up to 8 images, 10 MiB each, 20 MiB total).",
    "ko": "첨부 제한으로 이미지 {0}개를 제외했습니다 (최대 8개, 개별 10 MiB, 전체 20 MiB)."
  },
  "ui.unable.to.create.a.file.from.pasted.text.0": {
    "en": "Unable to create a file from pasted text: {0}",
    "ko": "붙여넣은 텍스트로 파일을 만들 수 없습니다: {0}"
  },
  "ui.image.attachment.limit.exceeded": {
    "en": "Image attachment limit exceeded.",
    "ko": "이미지 첨부 한도를 초과했습니다."
  },
  "ui.unable.to.save.the.image.attachment.0": {
    "en": "Unable to save the image attachment: {0}",
    "ko": "이미지 첨부를 저장할 수 없습니다: {0}"
  },
  "ui.the.image.is.unsupported.or.too.large": {
    "en": "The image is unsupported or too large.",
    "ko": "지원하지 않거나 크기가 너무 큰 이미지입니다."
  },
  "ui.the.original.image.no.longer.exists": {
    "en": "The original image no longer exists.",
    "ko": "이미지 원본이 더 이상 존재하지 않습니다."
  },
  "ui.unable.to.clean.up.temporary.image.files.0": {
    "en": "Unable to clean up temporary image files: {0}",
    "ko": "임시 이미지 파일을 정리할 수 없습니다: {0}"
  },
  "ui.unable.to.save.status.bar.settings.reloading.the.saved.settings": {
    "en": "Unable to save status bar settings. Reloading the saved settings.",
    "ko": "상태바 설정을 저장할 수 없습니다. 저장된 설정을 다시 불러옵니다."
  },
  "ui.no.workspace": {
    "en": "No workspace",
    "ko": "작업 공간 없음"
  },
  "ui.unsupported.image.format": {
    "en": "Unsupported image format.",
    "ko": "지원하지 않는 이미지 형식입니다."
  },
  "ui.symbolic.link.images.cannot.be.attached": {
    "en": "Symbolic link images cannot be attached.",
    "ko": "심볼릭 링크 이미지는 첨부할 수 없습니다."
  },
  "ui.image.size.is.outside.the.allowed.range": {
    "en": "Image size is outside the allowed range.",
    "ko": "이미지 크기가 허용 범위를 벗어났습니다."
  },
  "ui.the.image.changed.while.being.read": {
    "en": "The image changed while being read.",
    "ko": "이미지를 읽는 동안 파일이 변경되었습니다."
  },
  "ui.0.image.scope.is.invalid": {
    "en": "{0} image scope is invalid",
    "ko": "{0} 이미지 범위가 유효하지 않습니다"
  },
  "ui.unable.to.load.the.chat.view": {
    "en": "Unable to load the chat view.",
    "ko": "채팅 화면을 불러올 수 없습니다."
  },
  "ui.a.conversation.reset.is.already.processing": {
    "en": "A conversation reset is already processing.",
    "ko": "대화 초기화가 이미 진행 중입니다."
  },
  "ui.finish.or.cancel.the.current.run.first": {
    "en": "Finish or cancel the current run first.",
    "ko": "먼저 현재 실행을 완료하거나 취소하세요."
  },
  "ui.send.restore.or.remove.queued.messages.first": {
    "en": "Send, restore, or remove queued messages first.",
    "ko": "먼저 대기 메시지를 보내거나 복원 또는 제거하세요."
  },
  "ui.resolve.the.pending.human.decision.first": {
    "en": "Resolve the pending Human decision first.",
    "ko": "먼저 대기 중인 사용자 결정을 처리하세요."
  },
  "ui.wait.for.the.goal.control.request.to.finish": {
    "en": "Wait for the Goal control request to finish.",
    "ko": "목표 제어 요청이 완료될 때까지 기다려 주세요."
  },
  "ui.reconnected.to.the.active.run": {
    "en": "Reconnected to the active run.",
    "ko": "진행 중인 실행에 다시 연결했습니다."
  },
  "ui.the.previous.goal.control.request.is.still.processing.send.again.after.it.finishes": {
    "en": "The previous Goal control request is still processing. Send again after it finishes.",
    "ko": "이전 목표 제어 요청을 아직 처리하고 있습니다. 완료 후 다시 보내 주세요."
  },
  "ui.queued.messages.will.run.together.after.the.current.run.finishes": {
    "en": "Queued messages will run together after the current run finishes.",
    "ko": "현재 실행이 끝나면 대기 메시지를 함께 실행합니다."
  },
  "ui.queued.messages.will.be.processed.together.after.your.decision": {
    "en": "Queued messages will be processed together after your decision.",
    "ko": "사용자 결정 후 대기 메시지를 함께 처리합니다."
  },
  "ui.submitting.0.queued.messages.as.one.request.task.mode.model.and.reasoning.use.the.first.message.settings.permissions.use.their.common.allowed.scope": {
    "en": "Submitting {0} queued messages as one request. Task mode, model, and reasoning use the first message settings; permissions use their common allowed scope.",
    "ko": "대기 메시지 {0}개를 하나의 요청으로 제출합니다. 작업 모드·모델·추론은 첫 메시지 설정을, 권한은 공통 허용 범위를 사용합니다."
  },
  "ui.the.previous.goal.control.request.is.still.processing": {
    "en": "The previous Goal control request is still processing.",
    "ko": "이전 목표 제어 요청을 아직 처리하고 있습니다."
  },
  "ui.reopen.goal.after.the.current.run.finishes": {
    "en": "Reopen Goal after the current run finishes.",
    "ko": "현재 실행이 끝난 후 목표를 재개하세요."
  },
  "ui.unable.to.connect.the.goal.run.while.another.run.is.active": {
    "en": "Unable to connect the Goal run while another run is active.",
    "ko": "다른 실행이 진행 중이므로 목표 실행에 연결할 수 없습니다."
  },
  "ui.requested.cancellation.as.soon.as.the.goal.run.is.accepted": {
    "en": "Requested cancellation as soon as the Goal run is accepted.",
    "ko": "목표 실행이 접수되는 즉시 취소하도록 요청했습니다."
  },
  "ui.requested.cancellation.as.soon.as.the.run.is.accepted": {
    "en": "Requested cancellation as soon as the run is accepted.",
    "ko": "실행이 접수되는 즉시 취소하도록 요청했습니다."
  },
  "ui.execution.environment.check.failed.after.the.run.finishes.select.the.required.permissions.and.retry.with.your.next.message": {
    "en": "Execution environment check failed. After the run finishes, select the required permissions and retry with your next message.",
    "ko": "실행 환경 확인에 실패했습니다. 실행이 끝난 후 필요한 권한을 선택하고 다음 메시지로 다시 시도하세요."
  },
  "ui.preserved.partial.result.completion.unconfirmed.0": {
    "en": "Preserved partial result (completion unconfirmed):\n{0}",
    "ko": "보존된 부분 결과 (완료 미확인):\n{0}"
  },
  "ui.0.preserved.partial.result.completion.unconfirmed.1": {
    "en": "{0}\n\nPreserved partial result (completion unconfirmed):\n{1}",
    "ko": "{0}\n\n보존된 부분 결과 (완료 미확인):\n{1}"
  },
  "ui.timed.out.checking.agent.factory.run.status.check.the.run.in.the.runtime.records": {
    "en": "Timed out checking Agent Factory run status. Check the run in the runtime records.",
    "ko": "Agent Factory 실행 상태 확인 시간이 초과되었습니다. 런타임 기록에서 실행을 확인하세요."
  },
  "ui.cannot.safely.merge.inherited.and.explicit.permissions.for.queued.messages.restore.them.to.the.input.and.resend.with.matching.execution.permissions": {
    "en": "Cannot safely merge inherited and explicit permissions for queued messages. Restore them to the input and resend with matching execution permissions.",
    "ko": "대기 메시지의 상속 권한과 명시 권한을 안전하게 합칠 수 없습니다. 입력창으로 복원한 후 실행 권한을 맞추어 다시 보내세요."
  },
  "ui.queued.messages.have.different.execution.owners.or.verification.targets.and.were.not.merged.restore.the.input.for.each.original.target": {
    "en": "Queued messages have different execution owners or verification targets and were not merged. Restore the input for each original target.",
    "ko": "대기 메시지의 실행 소유자 또는 검증 대상이 달라 합치지 않았습니다. 각 원래 대상에 맞게 입력을 복원하세요."
  },
  "ui.unable.to.prepare.the.image.attachment.as.a.safe.local.file.0": {
    "en": "Unable to prepare the image attachment as a safe local file: {0}",
    "ko": "첨부 이미지를 안전한 로컬 파일로 준비할 수 없습니다: {0}"
  },
  "ui.your.decision.is.required.to.continue.the.run": {
    "en": "Your decision is required to continue the run.",
    "ko": "실행을 계속하려면 사용자 결정이 필요합니다."
  },
  "ui.the.agent.factory.run.failed": {
    "en": "The Agent Factory run failed.",
    "ko": "Agent Factory 실행에 실패했습니다."
  },
  "ui.the.agent.factory.run.completed": {
    "en": "The Agent Factory run completed.",
    "ko": "Agent Factory 실행이 완료되었습니다."
  },
  "ui.use.the.button.to.start.a.new.agent.chat": {
    "en": "Use the ＋ button to start a new agent chat.",
    "ko": "＋ 버튼으로 새 에이전트 채팅을 시작하세요."
  },
  "ui.unable.to.load.the.list.refresh.to.try.again.0": {
    "en": "Unable to load the list. Refresh to try again. {0}",
    "ko": "목록을 불러올 수 없습니다. 새로고침하여 다시 시도하세요. {0}"
  },
  "ui.new.chat": {
    "en": "New chat",
    "ko": "새 채팅"
  },
  "ui.open.agent": {
    "en": "Open Agent",
    "ko": "에이전트 열기"
  },
  "ui.rename.agent": {
    "en": "Rename Agent",
    "ko": "에이전트 이름 변경"
  },
  "ui.new.agent.group": {
    "en": "New Agent Group",
    "ko": "새 에이전트 그룹"
  },
  "ui.rename.group": {
    "en": "Rename Group",
    "ko": "그룹 이름 변경"
  },
  "ui.no.group": {
    "en": "No group",
    "ko": "그룹 없음"
  },
  "ui.select.agent.group": {
    "en": "Select Agent Group",
    "ko": "에이전트 그룹 선택"
  },
  "ui.unable.to.read.the.extension.version": {
    "en": "Unable to read the extension version.",
    "ko": "익스텐션 버전을 읽을 수 없습니다."
  },
  "ui.checking.agent.factory.plugin.dependencies": {
    "en": "Checking Agent Factory plugin dependencies…",
    "ko": "Agent Factory 플러그인 의존성 확인 중…"
  },
  "ui.an.unknown.error.occurred": {
    "en": "An unknown error occurred.",
    "ko": "알 수 없는 오류가 발생했습니다."
  },
  "ui.unable.to.start.agent.factory.0.check.the.workspace.extension.host.ssh.wsl.or.container.when.remote.then.retry": {
    "en": "Unable to start Agent Factory. {0} Check the workspace extension host (SSH, WSL or container when remote), then Retry.",
    "ko": "Agent Factory를 시작할 수 없습니다. {0} 작업 공간 익스텐션 호스트 (원격 사용 시 SSH, WSL 또는 컨테이너)를 확인한 후 다시 시도하세요."
  },
  "ui.retry": {
    "en": "Retry",
    "ko": "다시 시도"
  },
  "ui.unable.to.install.agent.factory.plugin.version.0.the.configured.catalogs.do.not.offer.this.exact.version.refresh.the.official.marketplace.or.install.the.matching.extension.version.then.retry": {
    "en": "Unable to install Agent Factory plugin version {0}. The configured catalogs do not offer this exact version. Refresh the official marketplace or install the matching extension version, then Retry.",
    "ko": "Agent Factory 플러그인 {0} 버전을 설치할 수 없습니다. 구성된 카탈로그에 해당 버전이 없습니다. 공식 마켓플레이스를 새로고침하거나 일치하는 익스텐션 버전을 설치한 후 다시 시도하세요."
  },
  "ui.agent.factory.plugin.installation": {
    "en": "Agent Factory plugin installation",
    "ko": "Agent Factory 플러그인 설치"
  },
  "ui.agent.factory.plugin.installation.result": {
    "en": "Agent Factory plugin installation result",
    "ko": "Agent Factory 플러그인 설치 결과"
  },
  "ui.unable.to.confirm.that.agent.factory.plugin.0.is.active.after.installation.check.the.codex.plugin.settings": {
    "en": "Unable to confirm that Agent Factory plugin {0} is active after installation. Check the Codex plugin settings.",
    "ko": "설치 후 Agent Factory 플러그인 {0}의 활성 상태를 확인할 수 없습니다. Codex 플러그인 설정을 확인하세요."
  },
  "ui.register.official.agent.factory.marketplace": {
    "en": "Register official Agent Factory marketplace",
    "ko": "공식 Agent Factory 마켓플레이스 등록"
  },
  "ui.marketplace.registration.result": {
    "en": "Marketplace registration result",
    "ko": "마켓플레이스 등록 결과"
  },
  "ui.unable.to.confirm.official.agent.factory.marketplace.registration.retry.after.checking.codex.marketplace.settings": {
    "en": "Unable to confirm official Agent Factory marketplace registration. Retry after checking Codex marketplace settings.",
    "ko": "공식 Agent Factory 마켓플레이스 등록을 확인할 수 없습니다. Codex 마켓플레이스 설정을 확인한 후 다시 시도하세요."
  },
  "ui.list.codex.marketplaces": {
    "en": "List Codex marketplaces",
    "ko": "Codex 마켓플레이스 목록 조회"
  },
  "ui.codex.marketplace.list": {
    "en": "Codex marketplace list",
    "ko": "Codex 마켓플레이스 목록"
  },
  "ui.the.codex.marketplace.list.has.an.invalid.format": {
    "en": "The Codex marketplace list has an invalid format.",
    "ko": "Codex 마켓플레이스 목록 형식이 유효하지 않습니다."
  },
  "ui.marketplace.name.conflict.agent.factory.is.configured.with.a.different.or.unconfirmed.source.resolve.it.in.codex.marketplace.settings.then.retry.no.source.was.overwritten": {
    "en": "Marketplace name conflict: agent-factory is configured with a different or unconfirmed source. Resolve it in Codex marketplace settings, then Retry. No source was overwritten.",
    "ko": "마켓플레이스 이름 충돌: agent-factory가 다른 출처 또는 확인되지 않은 출처로 구성되어 있습니다. Codex 마켓플레이스 설정에서 해결한 후 다시 시도하세요. 기존 출처는 덮어쓰지 않았습니다."
  },
  "ui.the.plugin.version.is.empty.or.invalid": {
    "en": "The plugin version is empty or invalid.",
    "ko": "플러그인 버전이 비어 있거나 유효하지 않습니다."
  },
  "ui.list.available.codex.plugins": {
    "en": "List available Codex plugins",
    "ko": "사용 가능한 Codex 플러그인 목록 조회"
  },
  "ui.list.installed.codex.plugins": {
    "en": "List installed Codex plugins",
    "ko": "설치된 Codex 플러그인 목록 조회"
  },
  "ui.0.returned.a.non.string.result": {
    "en": "{0} returned a non-string result.",
    "ko": "{0} 결과가 문자열이 아닙니다."
  },
  "ui.0.output.exceeded.the.size.limit": {
    "en": "{0} output exceeded the size limit.",
    "ko": "{0} 출력이 크기 한도를 초과했습니다."
  },
  "ui.0.failed.the.codex.cli.executable.was.not.found.check.its.installation.and.path": {
    "en": "{0} failed. The Codex CLI executable was not found. Check its installation and PATH.",
    "ko": "{0} 실패. Codex CLI 실행 파일을 찾을 수 없습니다. 설치 상태와 PATH를 확인하세요."
  },
  "ui.0.timed.out.please.try.again.shortly": {
    "en": "{0} timed out. Please try again shortly.",
    "ko": "{0} 시간이 초과되었습니다. 잠시 후 다시 시도하세요."
  },
  "ui.0.failed.codex.reported.1": {
    "en": "{0} failed. Codex reported: {1}",
    "ko": "{0} 실패. Codex 오류: {1}"
  },
  "ui.0.failed.codex.configuration.is.invalid.1": {
    "en": "{0} failed because the Codex configuration is invalid. Fix ~/.codex/config.toml (or the project .codex/config.toml): values under [features] must be true/false, and settings such as model belong above the first [section]. Codex reported: {1}",
    "ko": "Codex 설정 오류로 {0}에 실패했습니다. ~/.codex/config.toml(또는 프로젝트의 .codex/config.toml)을 수정하세요. [features] 아래 값은 true/false만 가능하며 model 같은 설정은 첫 [구역] 줄보다 위에 있어야 합니다. Codex 오류: {1}"
  },
  "ui.0.failed.check.the.codex.cli.installation.and.execution.environment": {
    "en": "{0} failed. Check the Codex CLI installation and execution environment.",
    "ko": "{0} 실패. Codex CLI 설치 상태와 실행 환경을 확인하세요."
  },
  "ui.the.codex.plugin.list.is.not.valid.json.0": {
    "en": "The Codex plugin list is not valid JSON. Output: {0}",
    "ko": "Codex 플러그인 목록이 유효한 JSON이 아닙니다. 출력: {0}"
  },
  "ui.empty.output": {
    "en": "(empty)",
    "ko": "(비어 있음)"
  },
  "ui.the.codex.plugin.list.json.is.missing.the.0.array": {
    "en": "The Codex plugin list JSON is missing the {0} array.",
    "ko": "Codex 플러그인 목록 JSON에 {0} 배열이 없습니다."
  },
  "ui.codex.plugin.list.record.0.has.an.invalid.format": {
    "en": "Codex plugin list record {0} has an invalid format.",
    "ko": "Codex 플러그인 목록의 {0}번째 레코드 형식이 유효하지 않습니다."
  },
  "ui.0.is.not.valid.json": {
    "en": "{0} is not valid JSON.",
    "ko": "{0}이(가) 유효한 JSON이 아닙니다."
  },
  "ui.0.is.not.a.json.object": {
    "en": "{0} is not a JSON object.",
    "ko": "{0}이(가) JSON 객체가 아닙니다."
  },
  "ui.missing.local.development.plugin.file.0": {
    "en": "Missing local development plugin file: {0}",
    "ko": "로컬 개발 플러그인 파일이 없습니다: {0}"
  },
  "ui.image.attachment.data.size.does.not.match": {
    "en": "Image attachment data size does not match.",
    "ko": "이미지 첨부 데이터 크기가 일치하지 않습니다."
  },
  "ui.image.content.does.not.match.its.media.type": {
    "en": "Image content does not match its media type.",
    "ko": "이미지 내용과 미디어 유형이 일치하지 않습니다."
  },
  "ui.the.configured.agent.factory.exec.py.is.not.a.valid.regular.file.0": {
    "en": "The configured Agent Factory exec.py is not a valid regular file: {0}",
    "ko": "설정된 Agent Factory exec.py가 유효한 일반 파일이 아닙니다: {0}"
  },
  "ui.unable.to.find.the.agent.factory.plugin.cache.0": {
    "en": "Unable to find the Agent Factory plugin cache: {0}",
    "ko": "Agent Factory 플러그인 캐시를 찾을 수 없습니다: {0}"
  },
  "ui.matching.extension.version.0": {
    "en": " matching extension version {0}",
    "ko": " (익스텐션 {0} 버전과 일치)"
  },
  "ui.unable.to.find.0.in.the.agent.factory.plugin.1.installed.from.the.marketplace": {
    "en": "Unable to find {0} in the Agent Factory plugin{1} installed from the marketplace.",
    "ko": "마켓플레이스에서 설치한 Agent Factory 플러그인{1}에서 {0}을(를) 찾을 수 없습니다."
  },
  "ui.invalid.agent.factory.storage.location.response": {
    "en": "Invalid Agent Factory storage location response.",
    "ko": "Agent Factory 저장 위치 응답이 유효하지 않습니다."
  },
  "ui.agent.factory.storage.home.binding.does.not.match": {
    "en": "Agent Factory storage home binding does not match.",
    "ko": "Agent Factory 저장 홈 바인딩이 일치하지 않습니다."
  },
  "ui.invalid.agent.factory.managed.path": {
    "en": "Invalid Agent Factory managed path.",
    "ko": "Agent Factory 관리 경로가 유효하지 않습니다."
  },
  "ui.update.to.an.agent.factory.runtime.that.provides.native.capability.information": {
    "en": "Update to an Agent Factory runtime that provides native capability information.",
    "ko": "기본 기능 정보를 제공하는 Agent Factory 런타임으로 업데이트하세요."
  },
  "ui.invalid.codex.capability.response.format": {
    "en": "Invalid Codex capability response format.",
    "ko": "Codex 기능 응답 형식이 유효하지 않습니다."
  },
  "ui.agent.factory.goal.control.accepted.an.unexpected.run": {
    "en": "Agent Factory Goal control accepted an unexpected run.",
    "ko": "Agent Factory 목표 제어에서 예상하지 않은 실행이 접수되었습니다."
  },
  "ui.the.agent.factory.runtime.returned.an.invalid.conversation.reset.response": {
    "en": "The Agent Factory runtime returned an invalid conversation reset response.",
    "ko": "Agent Factory 런타임의 대화 초기화 응답이 유효하지 않습니다."
  },
  "ui.update.the.agent.factory.plugin.and.codex.to.versions.that.support.the.selected.task.mode": {
    "en": "Update the Agent Factory plugin and Codex to versions that support the selected task mode.",
    "ko": "선택한 작업 모드를 지원하는 버전으로 Agent Factory 플러그인과 Codex를 업데이트하세요."
  },
  "ui.notice.repeated": {
    "en": "{0} times",
    "ko": "{0}회"
  },
  "ui.notice.repeated.at": {
    "en": "{0} times · last {1}",
    "ko": "{0}회 · 마지막 {1}"
  },
  "ui.notice.provider": {
    "en": "The provider",
    "ko": "공급자"
  },
  "ui.notice.signin": {
    "en": "{0} needs you to sign in again, so the run did not start. Sign in again under Settings > Providers, then send the message again.",
    "ko": "{0} 로그인이 필요해 실행하지 못했습니다. 설정의 공급자에서 다시 로그인한 뒤 다시 보내 주세요."
  },
  "ui.notice.signin.command": {
    "en": "{0} needs you to sign in again, so the run did not start. Sign in again in a terminal ({1}), then send the message again.",
    "ko": "{0} 로그인이 필요해 실행하지 못했습니다. 터미널에서 다시 로그인({1})한 뒤 다시 보내 주세요."
  },
  "ui.notice.run.record.missing": {
    "en": "A deleted run record ({0}, {1}) could not be read. Some helper status may not show; you can keep using this chat.",
    "ko": "지워진 실행 기록({0}, {1})을 읽지 못했습니다. 보조자 상태가 일부 보이지 않을 수 있지만 대화는 계속하실 수 있습니다."
  },
  "ui.notice.file.missing": {
    "en": "A file was not found: {0}",
    "ko": "파일을 찾지 못했습니다: {0}"
  },
  "ui.the.current.agent.factory.runtime.has.an.incompatible.0.image.transfer.contract": {
    "en": "The current Agent Factory runtime has an incompatible {0} image transfer contract. ",
    "ko": "현재 Agent Factory 런타임의 {0} 이미지 전송 계약이 호환되지 않습니다. "
  },
  "ui.provider.does.not.support.image.input": {
    "en": "The selected execution provider does not support image input. To send these images, start a new chat with a provider that supports images.",
    "ko": "선택한 실행 공급자는 이미지 입력을 지원하지 않습니다. 이미지를 전송하려면 이미지 입력을 지원하는 공급자로 새 채팅을 시작하세요."
  },
  "ui.image.input.unavailable.0": {
    "en": "Image input is unavailable: {0}",
    "ko": "이미지 입력을 사용할 수 없습니다: {0}"
  },
  "ui.clipboard.image.format.unsupported": {
    "en": "Unable to read this image. Copy it again or attach a PNG, JPEG, GIF, or WebP file.",
    "ko": "이미지를 읽을 수 없습니다. 다시 복사하거나 PNG·JPEG·GIF·WebP 파일로 첨부하세요."
  },
  "ui.install.or.update.the.agent.factory.plugin.to.a.version.compatible.with.this.extension.then": {
    "en": "Install or update the Agent Factory plugin to a version compatible with this extension, then ",
    "ko": "이 익스텐션과 호환되는 Agent Factory 플러그인을 설치하거나 업데이트한 후 "
  },
  "ui.reload.the.vs.code.extension.host.and.try.attaching.the.images.again": {
    "en": "reload the VS Code extension host and try attaching the images again.",
    "ko": "VS Code 익스텐션 호스트를 다시 로드하고 이미지를 다시 첨부하세요."
  },
  "ui.the.current.runtime.0.command.does.not.support.these.settings.1": {
    "en": "The current runtime {0} command does not support these settings: {1}.",
    "ko": "현재 런타임의 {0} 명령은 다음 설정을 지원하지 않습니다: {1}."
  },
  "ui.unable.to.run.agent.factory.exec.py": {
    "en": "Unable to run Agent Factory exec.py.",
    "ko": "Agent Factory exec.py를 실행할 수 없습니다."
  },
  "ui.image.file.size.is.outside.the.allowed.range": {
    "en": "Image file size is outside the allowed range.",
    "ko": "이미지 파일 크기가 허용 범위를 벗어났습니다."
  },
  "ui.the.image.file.changed.while.being.read": {
    "en": "The image file changed while being read.",
    "ko": "이미지 파일을 읽는 동안 변경되었습니다."
  },
  "ui.invalid.agent.factory.progress.event.request": {
    "en": "Invalid Agent Factory progress event request.",
    "ko": "Agent Factory 진행 이벤트 요청이 유효하지 않습니다."
  },
  "ui.invalid.agent.factory.session.list.response": {
    "en": "Invalid Agent Factory session list response.",
    "ko": "Agent Factory 세션 목록 응답이 유효하지 않습니다."
  },
  "ui.invalid.main.agent.identifier": {"en": "Invalid owner identifier.", "ko": "담당자 식별자가 유효하지 않습니다."},
  "ui.invalid.main.agent.run.identifier": {"en": "Invalid owner run identifier.", "ko": "담당자 실행 식별자가 유효하지 않습니다."},
  "ui.the.current.agent.factory.runtime.does.not.support.execution.permission.selection.update.the.plugin.and.try.again": {
    "en": "The current Agent Factory runtime does not support execution permission selection. Update the plugin and try again.",
    "ko": "현재 Agent Factory 런타임은 실행 권한 선택을 지원하지 않습니다. 플러그인을 업데이트한 후 다시 시도하세요."
  },
  "ui.the.agent.factory.runtime.did.not.return.a.valid.json.response": {
    "en": "The Agent Factory runtime did not return a valid JSON response.",
    "ko": "Agent Factory 런타임이 유효한 JSON 응답을 반환하지 않았습니다."
  },
  "ui.the.agent.factory.runtime.command.failed.with.exit.code.0": {
    "en": "The Agent Factory runtime command failed with exit code {0}.",
    "ko": "Agent Factory 런타임 명령이 종료 코드 {0}(으)로 실패했습니다."
  },
  "ui.agent.factory.exec.py.is.not.a.regular.file": {
    "en": "Agent Factory exec.py is not a regular file.",
    "ko": "Agent Factory exec.py가 일반 파일이 아닙니다."
  },
  "ui.the.agent.factory.runtime.returned.a.result.path.outside.the.expected.scope": {
    "en": "The Agent Factory runtime returned a result path outside the expected scope.",
    "ko": "Agent Factory 런타임의 결과 경로가 예상 범위를 벗어났습니다."
  },
  "ui.the.agent.factory.result.file.is.missing.or.exceeds.the.size.limit": {
    "en": "The Agent Factory result file is missing or exceeds the size limit.",
    "ko": "Agent Factory 결과 파일이 없거나 크기 한도를 초과했습니다."
  },
  "ui.invalid.execution.permissions": {
    "en": "Invalid execution permissions.",
    "ko": "실행 권한이 유효하지 않습니다."
  },
  "ui.goal.status.needs.attention": {
    "en": "Goal status needs attention",
    "ko": "목표 상태 확인 필요"
  },
  "ui.the.goal.is.active.codex.will.continue.with.the.next.turn": {
    "en": "The goal is active. Codex will continue with the next turn.",
    "ko": "목표가 활성화되어 있습니다. Codex가 다음 턴을 계속 진행합니다."
  },
  "ui.main.agent.connected": {"en": "Owner connected", "ko": "담당자 연결됨"},
  "ui.main.agent.is.analyzing.the.request": {"en": "Owner is analyzing the request", "ko": "담당자가 요청 분석 중"},
  "ui.finalizing.response": {
    "en": "Finalizing response",
    "ko": "응답 마무리 중"
  },
  "ui.no.command.details": {
    "en": "No command details",
    "ko": "명령 상세 없음"
  },
  "ui.checking.command.failure": {
    "en": "Checking command failure",
    "ko": "명령 실패 확인 중"
  },
  "ui.analyzing.results": {
    "en": "Analyzing results",
    "ko": "결과 분석 중"
  },
  "ui.running.command": {
    "en": "Running command",
    "ko": "명령 실행 중"
  },
  "ui.checking.response.record": {
    "en": "Checking response record",
    "ko": "응답 기록 확인 중"
  },
  "ui.recording.response": {
    "en": "Recording response",
    "ko": "응답 기록 중"
  },
  "ui.no.changed.file.details": {
    "en": "No changed file details",
    "ko": "변경된 파일 상세 없음"
  },
  "ui.checking.git.changes": {
    "en": "Checking Git changes",
    "ko": "Git 변경 사항 확인 중"
  },
  "ui.applying.git.changes": {
    "en": "Applying Git changes",
    "ko": "Git 변경 사항 적용 중"
  },
  "ui.no.tool.details": {
    "en": "No tool details",
    "ko": "도구 상세 없음"
  },
  "ui.checking.connected.tool.failure": {
    "en": "Checking connected tool failure",
    "ko": "연결된 도구 실패 확인 중"
  },
  "ui.web.search": { "en": "Web search", "ko": "웹 검색" },
  "ui.web.page.open": { "en": "Open webpage", "ko": "웹페이지 열기" },
  "ui.web.page.opening": { "en": "Opening webpage", "ko": "웹페이지 여는 중" },
  "ui.web.page.open.failed": { "en": "Failed to open webpage", "ko": "웹페이지 열기 실패" },
  "ui.searching.the.web": { "en": "Searching the web", "ko": "웹 검색 중" },
  "ui.web.search.failed": { "en": "Web search failed", "ko": "웹 검색 실패" },
  "ui.running.connected.tool": {
    "en": "Running connected tool",
    "ko": "연결된 도구 실행 중"
  },
  "ui.invalid.native.goal.state": {
    "en": "Invalid native Goal state.",
    "ko": "기본 목표 상태가 유효하지 않습니다."
  },
  "ui.agent.factory.runtime.output.exceeded.the.size.limit": {
    "en": "Agent Factory runtime output exceeded the size limit.",
    "ko": "Agent Factory 런타임 출력이 크기 한도를 초과했습니다."
  },
  "ui.unable.to.start.the.agent.factory.runtime.process.0": {
    "en": "Unable to start the Agent Factory runtime process: {0}",
    "ko": "Agent Factory 런타임 프로세스를 시작할 수 없습니다: {0}"
  },
  "ui.the.agent.factory.runtime.command.timed.out": {
    "en": "The Agent Factory runtime command timed out.",
    "ko": "Agent Factory 런타임 명령 시간이 초과되었습니다."
  },
  "ui.the.agent.factory.runtime.did.not.return.a.valid.run.acceptance.response": {
    "en": "The Agent Factory runtime did not return a valid run acceptance response.",
    "ko": "Agent Factory 런타임이 유효한 실행 접수 응답을 반환하지 않았습니다."
  },
  "ui.invalid.agent.factory.runtime.execution.status": {
    "en": "Invalid Agent Factory runtime execution status.",
    "ko": "Agent Factory 런타임 실행 상태가 유효하지 않습니다."
  },
  "ui.invalid.agent.factory.0.format": {
    "en": "Invalid Agent Factory {0} format.",
    "ko": "Agent Factory {0} 형식이 유효하지 않습니다."
  },
  "ui.unsafe.link.or.file.type.in.an.agent.factory.managed.path": {
    "en": "Unsafe link or file type in an Agent Factory managed path.",
    "ko": "Agent Factory 관리 경로에 안전하지 않은 링크 또는 파일 유형이 있습니다."
  },
  "ui.unsafe.agent.factory.file.path.or.size": {
    "en": "Unsafe Agent Factory file path or size.",
    "ko": "Agent Factory 파일 경로 또는 크기가 안전하지 않습니다."
  },
  "ui.the.agent.factory.file.was.replaced.while.being.read": {
    "en": "The Agent Factory file was replaced while being read.",
    "ko": "Agent Factory 파일을 읽는 동안 교체되었습니다."
  },
  "status.agents": {
    "en": "Work {0} · Verification {1}",
    "ko": "작업 {0} · 검증 {1}"
  },
  "status.runningAgents": {
    "en": "Work {0} · Verification {1} in progress",
    "ko": "작업 {0} · 검증 {1} 진행 중"
  },
  "queue.count": {
    "en": "{0} queued",
    "ko": "대기 {0}건"
  },
  "queue.expand": {
    "en": "Queued messages {0} items · Expand/collapse list",
    "ko": "대기 메시지 {0}개 · 목록 펼치기/접기"
  },
  "toolbar.questions": {
    "en": "Sent messages ({0})",
    "ko": "보낸 메시지 ({0})"
  },
  "attachment.open": {
    "en": "{0} · Open original",
    "ko": "{0} · 원본 열기"
  },
  "attachment.remove": {
    "en": "{0} · Remove attachment",
    "ko": "{0} · 첨부 제거"
  },
  "duration.seconds": {
    "en": "{0}s",
    "ko": "{0}초"
  },
  "duration.minutes": {
    "en": "{0}m {1}s",
    "ko": "{0}분 {1}초"
  },
  "duration.hours": {
    "en": "{0}h {1}m {2}s",
    "ko": "{0}시간 {1}분 {2}초"
  },
  "activity.skill.read": {
    "en": "Read Skill · {0}",
    "ko": "스킬 읽기 · {0}"
  },
  "activity.skill.reading": {
    "en": "Reading Skill · {0}",
    "ko": "스킬 읽는 중 · {0}"
  },
  "activity.result.read": {
    "en": "Read run result",
    "ko": "실행 결과 읽기"
  },
  "activity.result.reading": {
    "en": "Reading run result",
    "ko": "실행 결과 읽는 중"
  },
  "activity.verb.read.started": {"en": "Reading", "ko": "읽는 중"},
  "activity.verb.read.completed": {"en": "Read", "ko": "읽음"},
  "activity.verb.read.failed": {"en": "Read failed", "ko": "읽기 실패"},
  "activity.verb.search.started": {"en": "Searching", "ko": "검색 중"},
  "activity.verb.search.completed": {"en": "Searched", "ko": "검색함"},
  "activity.verb.search.failed": {"en": "Search failed", "ko": "검색 실패"},
  "activity.verb.list.started": {"en": "Listing", "ko": "확인 중"},
  "activity.verb.list.completed": {"en": "Listed", "ko": "확인함"},
  "activity.verb.list.failed": {"en": "Listing failed", "ko": "확인 실패"},
  "activity.verb.skill.started": {"en": "Reading Skill", "ko": "스킬 읽는 중"},
  "activity.verb.skill.completed": {"en": "Read Skill", "ko": "스킬 읽음"},
  "activity.verb.skill.failed": {"en": "Skill read failed", "ko": "스킬 읽기 실패"},
  "activity.verb.git.started": {"en": "Running Git", "ko": "Git 실행 중"},
  "activity.verb.git.completed": {"en": "Ran Git", "ko": "Git 실행함"},
  "activity.verb.git.failed": {"en": "Git failed", "ko": "Git 실패"},
  "activity.verb.edit.started": {"en": "Editing", "ko": "수정 중"},
  "activity.verb.edit.completed": {"en": "Edited", "ko": "수정함"},
  "activity.verb.edit.failed": {"en": "Edit failed", "ko": "수정 실패"},
  "activity.verb.run.started": {"en": "Running", "ko": "실행 중"},
  "activity.verb.run.completed": {"en": "Ran", "ko": "실행함"},
  "activity.verb.run.failed": {"en": "Run failed", "ko": "실행 실패"},
  "activity.verb.test.started": {"en": "Testing", "ko": "테스트 중"},
  "activity.verb.test.completed": {"en": "Tested", "ko": "테스트함"},
  "activity.verb.test.failed": {"en": "Test failed", "ko": "테스트 실패"},
  "activity.verb.web.started": {"en": "Searching the web", "ko": "웹 검색 중"},
  "activity.verb.web.completed": {"en": "Searched the web", "ko": "웹 검색함"},
  "activity.verb.web.failed": {"en": "Web search failed", "ko": "웹 검색 실패"},
  "activity.verb.page.started": {"en": "Opening page", "ko": "페이지 여는 중"},
  "activity.verb.page.completed": {"en": "Opened page", "ko": "페이지 열람함"},
  "activity.verb.page.failed": {"en": "Page failed to open", "ko": "페이지 열기 실패"},
  "activity.verb.tool.started": {"en": "Calling tool", "ko": "도구 호출 중"},
  "activity.verb.tool.completed": {"en": "Called tool", "ko": "도구 호출함"},
  "activity.verb.tool.failed": {"en": "Tool failed", "ko": "도구 호출 실패"},
  "activity.verb.think.started": {"en": "Thinking", "ko": "생각 중"},
  "activity.verb.think.completed": {"en": "Thought", "ko": "생각함"},
  "activity.verb.think.failed": {"en": "Thinking stopped", "ko": "생각 중단"},
  "activity.state.approval": {"en": "Waiting for approval", "ko": "승인 대기"},
  "activity.state.answer": {"en": "Waiting for your answer", "ko": "답변 대기"},
  "activity.error.unrecorded": {"en": "No reason was recorded", "ko": "실패 이유가 기록되지 않음"},
  "activity.result.lines.range": {"en": "lines {0}–{1}", "ko": "{0}–{1}행"},
  "activity.result.lines.from": {"en": "from line {0}", "ko": "{0}행부터"},
  "activity.result.lines": {"en": "{0} lines", "ko": "{0}줄"},
  "activity.result.matches": {"en": "{0} matches", "ko": "{0}개 일치"},
  "activity.result.items": {"en": "{0} items", "ko": "{0}개 항목"},
  "activity.result.output": {"en": "{0} lines of output", "ko": "{0}줄 출력"},
  "activity.result.exit": {"en": "exit code {0}", "ko": "종료 코드 {0}"},
  "activity.result.exit.compact": {"en": "exit {0}", "ko": "종료 {0}"},
  "activity.target.in": {"en": "{0} in {1}", "ko": "{0} in {1}"},
  "activity.duration.ms": {"en": "{0}ms", "ko": "{0}ms"},
  "activity.tooltip.started": {"en": "Started {0}", "ko": "시작 {0}"},
  "activity.tooltip.duration": {"en": "Took {0}", "ko": "소요 {0}"},
  "activity.tooltip.exit": {"en": "Exit code {0}", "ko": "종료 코드 {0}"},
  "reference.work.agent": {
    "en": "Work Agent",
    "ko": "작업 에이전트"
  },
  "reference.work.run": {
    "en": "Work Run",
    "ko": "작업 실행"
  },
  "reference.work.session": {
    "en": "Work Session",
    "ko": "작업 세션"
  },
  "reference.loop": {
    "en": "Loop",
    "ko": "반복 실행"
  },
  "diff.files": {
    "en": "{0} files",
    "ko": "파일 {0}개"
  },
  "image.unavailable": {
    "en": "{0} (Unable to load image)",
    "ko": "{0} (이미지를 불러올 수 없습니다)"
  },
  "image.default": {
    "en": "Image",
    "ko": "이미지"
  },
  "host.workspace.required": {"en": "Open a VS Code workspace to run an owner.", "ko": "담당자를 실행하려면 VS Code 작업 공간을 여세요."},
  "host.setting.model": {
    "en": "model changes",
    "ko": "모델 변경"
  },
  "host.setting.reasoning": {
    "en": "reasoning effort",
    "ko": "추론 수준"
  },
  "message.lines.2": {
    "en": "{0}\n{1}",
    "ko": "{0}\n{1}"
  },
  "message.lines.3": {
    "en": "{0}\n{1}\n{2}",
    "ko": "{0}\n{1}\n{2}"
  },
  "message.lines.4": {
    "en": "{0}\n{1}\n{2}\n{3}",
    "ko": "{0}\n{1}\n{2}\n{3}"
  }
};
  function locale(selection, host) {
    return selection === "ko" || selection === "en" ? selection : /^ko(?:-|$)/i.test(host || "") ? "ko" : "en";
  }
  const renderedMessages = new Map();
  function describe(value) { return renderedMessages.get(value); }
  function format(key, language, ...values) {
    const message = messages[key];
    const template = message?.[locale(language)] || message?.en || key;
    const text = template.replace(/\{(\d+)\}/g, (match, index) => index < values.length ? (typeof values[index] === "object" ? resolve(values[index], language, "") : String(values[index])) : match);
    renderedMessages.set(text, { key, values });
    if (renderedMessages.size > 2048) renderedMessages.delete(renderedMessages.keys().next().value);
    return text;
  }
  // Only explicitly marked template nodes are translated. Never walk message content.
  function apply(container, language) {
    for (const element of container.querySelectorAll("[data-i18n]")) {
      element.textContent = format(element.dataset.i18n, language);
    }
    for (const attribute of ["title", "aria-label", "aria-description", "placeholder"]) {
      for (const element of container.querySelectorAll("[data-i18n-" + attribute + "]")) {
        element.setAttribute(attribute, format(element.getAttribute("data-i18n-" + attribute), language));
      }
    }
  }
  function validDescriptor(descriptor, depth = 0) {
    return depth < 8 && descriptor && typeof descriptor.key === "string" && Object.hasOwn(messages, descriptor.key) &&
      Array.isArray(descriptor.values) && descriptor.values.length <= 100 && descriptor.values.every(value =>
        ["string", "number", "boolean"].includes(typeof value) || validDescriptor(value, depth + 1));
  }
  function resolve(descriptor, language, fallback) {
    return validDescriptor(descriptor) ? format(descriptor.key, language, ...descriptor.values) : fallback;
  }
  return { messages, locale, format, apply, describe, resolve };
});
