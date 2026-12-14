## ADDED Requirements

### Requirement: Select and validate a bounded list of browser replay files

The `/upload` browser UI SHALL allow a currently authorized uploader, admin or owner to select one through ten files with a multiple-file picker and explicitly start the valid files using `선택한 파일 업로드`. It SHALL display each selected file's name and size before upload, accept `.rofl` case-insensitively, and reject zero-byte files or files larger than the existing `MAX_UPLOAD_BYTES` limit of 64MiB without a reservation. Invalid rows SHALL remain visible with their reason while other valid files remain eligible. A selection exceeding ten files SHALL be rejected as a whole without replacing the current list or silently truncating it. Canceling the picker SHALL preserve the list. Users SHALL be able to remove rows or clear the list before execution; selecting a new accepted list SHALL replace the previous list with notice that previous results will be cleared.

#### Scenario: Several valid replays are selected

- **WHEN** the user selects three valid `.rofl` files
- **THEN** all three appear in the selected order and no reservation starts until explicit upload submission

#### Scenario: Valid and invalid files are mixed

- **WHEN** a selection contains a valid replay, a text file, an empty replay and a replay larger than 64MiB
- **THEN** each invalid file displays its reason and only the valid replay is eligible for reservation and upload

#### Scenario: Selection exceeds the batch limit

- **WHEN** the user selects eleven files while another list is displayed
- **THEN** the UI explains the ten-file maximum, keeps the previous list and makes no upload request for the rejected selection

#### Scenario: No valid file remains

- **WHEN** the list is empty or contains only invalid files
- **THEN** the upload action is disabled and no reservation is sent

### Requirement: Execute each file independently in a sequential browser queue

The browser SHALL execute at most one valid file pipeline at a time in selected order, reserving that file only when its execution starts. An invalidated SDK operation can remain unsettled but SHALL have no authority to schedule subsequent stages or files. Each valid pipeline SHALL use the existing `/api/uploads` binding, direct Blob upload through `/api/blob/upload`, and `/api/process` request and response contracts. It SHALL keep each file's binding, URL, original filename and `File.lastModified` separate. It SHALL NOT reserve waiting files in advance, send replay bytes through an application API, combine files into one server transaction, or use file metadata as proof of duplicate content. The browser SHALL retain `File` references without eagerly reading every replay into memory.

#### Scenario: A file is still being processed

- **WHEN** the first replay is uploading or awaiting a processing result
- **THEN** the next replay has no reservation and its pipeline starts only after the first reaches a result that permits continuation

#### Scenario: Different files share the same filename

- **WHEN** two selected files have the same name but different contents
- **THEN** each receives its own client item identity and server binding, and both reach the server's existing content-hash duplicate check

#### Scenario: A single replay is selected

- **WHEN** the user submits exactly one valid replay
- **THEN** the queue completes the existing single-file flow and provides the returned game link and duplicate result

### Requirement: Show per-file progress and preserve partial results

The UI SHALL distinguish waiting, reserving, uploading with percentage, processing, saved, duplicate, failed, outcome unknown and not-started states. Saved and duplicate rows SHALL retain their respective `gameId` links and original file identity. The summary SHALL count saved, duplicate, failed, unknown and not-started items separately; resolved-item progress SHALL include saved, duplicate, failed and unknown items and exclude unstarted items. Transfer completion SHALL NOT be labeled as successful storage. Later failures SHALL NOT erase earlier results or roll back successful files.

#### Scenario: A batch contains successful duplicate and rejected replays

- **WHEN** one replay is saved, one is returned as a duplicate and one fails parsing
- **THEN** the UI shows one saved, one duplicate and one failed result, with the two valid game links retained

#### Scenario: Byte transfer completes before processing

- **WHEN** the upload callback reports 100 percent but processing has not returned a valid success result
- **THEN** the row displays processing or its actual current state and is not counted as saved

### Requirement: Continue after file-specific rejection and stop on shared blocking conditions

Local validation errors and explicit file-specific processing errors SHALL affect only their rows and SHALL permit remaining valid files to proceed. A confirmed HTTP 401 or 403 SHALL stop further queue requests with login or permission guidance. A reservation HTTP 429 SHALL mark that file and remaining queued files as not started, preserve completed results and stop further reservations. On any shared stop, later files that have not begun a new attempt SHALL retain their existing confirmed-failure or not-started state and reason; only queued files SHALL be reclassified as not started. Reservation transport/service errors, unknown Blob token or transfer errors, and shared service failures SHALL stop the queue with stage-specific guidance. Unclassified SDK errors SHALL NOT be represented as confirmed authentication failures. The UI SHALL NOT automatically navigate away from partial results or invent remaining quota/reset times absent from the web response.

A processing HTTP 502 carrying the existing `{ error: "Could not download the uploaded file." }` response SHALL mark the current file as a confirmed pre-storage failure and stop the remaining queue without further reservations. The client SHALL NOT assume that this response identifies a file-specific defect: the server also uses it for Blob read outages and timeouts. An unrecognized or unreadable processing 502 response SHALL be handled as an unknown processing outcome and SHALL also stop the queue. Retry and continuation SHALL require explicit user action.

#### Scenario: A replay fails parsing

- **WHEN** processing one replay returns HTTP 422
- **THEN** that file displays its failure and the next valid replay begins independently

#### Scenario: Quota is exhausted partway through a batch

- **WHEN** the first two files have completed and the third reservation returns HTTP 429
- **THEN** completed results remain visible, the third and later files are shown as not uploaded, and no subsequent automatic reservation occurs

#### Scenario: Session or upload permission is lost

- **WHEN** a browser API returns 401 or 403 during the queue
- **THEN** the queue stops, preserves earlier results and explains the required login or permission action without automatically redirecting the page

#### Scenario: Blob SDK hides the original token error

- **WHEN** Blob upload throws a generic token retrieval error without a reliable HTTP status
- **THEN** the queue stops with a transfer/session-check message, does not claim a confirmed 401 and does not automatically retry or reserve later files

#### Scenario: Shared Blob read outage returns a known download failure

- **WHEN** the first file's processing request returns the known download-failure JSON with HTTP 502 while several valid files are queued for their first attempts
- **THEN** the current file is marked failed before storage, all queued files are marked not started, and no further reservation, transfer or processing request is sent automatically

#### Scenario: An unrecognized processing 502 is received

- **WHEN** a dispatched processing request returns HTTP 502 without the known download-failure JSON
- **THEN** the current file is marked outcome unknown and the queue stops without claiming that storage failed

### Requirement: Represent uncertain processing outcomes truthfully

When a dispatched processing request times out, loses its response, returns an ambiguous server failure or a consumed-binding 409, or returns an unreadable/unusable success response, the file SHALL be labeled `결과 확인 필요` and the remaining queue SHALL stop. The UI SHALL explain that storage may have succeeded and link to the game list. It SHALL NOT treat this as proven rollback, resend the consumed processing binding, or automatically create a new reservation. A known pre-processing authorization/service rejection and explicit file-specific failures SHALL remain distinct from ambiguous outcomes.

#### Scenario: Server commits but the client loses the response

- **WHEN** the processing response is lost after the server might have stored a game
- **THEN** the row is marked outcome unknown, no automatic retry occurs, and the user can inspect the game list before deciding whether to select the file again

#### Scenario: A processing request exceeds the client deadline

- **WHEN** the processing request is aborted after the 70-second wait limit
- **THEN** the UI uses the same outcome-unknown handling and does not claim that server processing has been canceled

### Requirement: Retry only explicitly eligible files with fresh bindings

The UI SHALL provide a manual failed-file retry for valid files with a confirmed failure, using a fresh reservation for each attempted file. Successful, duplicate, locally invalid and outcome-unknown files SHALL be excluded. A separate explicit continuation action SHALL resume not-started files in their original order after a queue stop. Retry and continuation SHALL use the same execution lock and authorization/quota checks as the original run. The UI SHALL state that fresh reservations can consume additional quota and SHALL NOT implement automatic retries, quota polling, or timer-driven continuation. Re-selecting a file after checking an unknown result SHALL be an explicit new batch action with notice of possible prior storage.

#### Scenario: Only one file failed

- **WHEN** the user chooses failed-file retry after two files succeeded and one failed
- **THEN** only the failed file receives a fresh binding, both successful results remain, and the old failed binding is not reused

#### Scenario: Uncertain and failed rows coexist

- **WHEN** a batch contains one confirmed failure and one outcome-unknown file
- **THEN** failed-file retry selects only the confirmed failure and the unknown row continues to offer result-check guidance

#### Scenario: A retry run stops before reaching other failed files

- **WHEN** a manual failed-file retry encounters a shared blocking condition before later failed files start their new attempts
- **THEN** those later files retain their previous failure reasons and remain eligible for failed-file retry; only queued files are reclassified as not started

#### Scenario: A continuation stops before reaching other unstarted files

- **WHEN** a continuation stops while later files already have not-started reasons
- **THEN** those later files retain their existing reasons and remain eligible for explicit continuation

#### Scenario: Continue after an upload limit interruption

- **WHEN** the user explicitly resumes files that were not started after a 429
- **THEN** reservations are attempted one at a time under the current server budget, and another 429 stops the queue again without a retry loop

### Requirement: Bound queue lifetime and avoid duplicate execution

The browser SHALL prevent overlapping runs, including rapid repeated submission before a render, retry/continue overlap and file-list edits during execution. Reservation, the complete Blob stage including client-token retrieval, and processing waits SHALL be bounded at 30 seconds, five minutes and 70 seconds respectively. An application-owned deadline/cancellation race SHALL end the queue's wait independently of whether the underlying SDK honors an abort signal. On expiry the queue SHALL invalidate the attempt, record its stage-appropriate failure or unknown result, stop waiting files and release the execution lock without waiting for the underlying request to settle. Abort signals SHALL still be used as best-effort request cancellation.

The deadline race SHALL wrap each stage's request rather than an unconditional background pipeline. Before every subsequent stage and state mutation the executor SHALL verify that the run and attempt remain valid. Late success, failure or progress from an invalidated attempt SHALL NOT dispatch processing, create another reservation, start another file or overwrite current results. Late rejected promises SHALL be handled. The queue SHALL clean up its timers and listeners when the race settles. Unmounting SHALL invalidate the attempt and stop subsequent work without promising server rollback. File selections and bindings SHALL remain in page memory only; queue-owned references SHALL be released when cleared or replaced, while an unsettled SDK operation can retain internal references until it ends. The UI SHALL explain before execution and login navigation that reload, navigation or re-login does not restore the queue.

#### Scenario: Start is clicked repeatedly

- **WHEN** the user submits twice before React updates the busy state
- **THEN** at most one queue starts and each file receives at most one reservation for that attempt

#### Scenario: An old progress callback arrives during a retry

- **WHEN** the prior attempt reports progress after a new attempt has begun
- **THEN** the old event does not change the new attempt's progress or result

#### Scenario: SDK token retrieval ignores cancellation

- **WHEN** the installed SDK's client-token request remains unresolved and the five-minute Blob-stage deadline expires
- **THEN** the UI leaves the busy state, records a Blob-stage failure, marks waiting files not started and allows an explicit retry without waiting for the token request to settle

#### Scenario: An expired SDK call settles after a retry starts

- **WHEN** an earlier Blob-stage attempt has timed out and its SDK call later succeeds or rejects after an explicit retry begins
- **THEN** the old attempt does not call `/api/process`, reserve another file, overwrite the new attempt or produce an unhandled rejection

#### Scenario: The user leaves during processing

- **WHEN** the upload component unmounts while processing is pending
- **THEN** no next file starts, client requests are aborted where supported and later navigation does not claim that the current server operation was rolled back or automatically restored

### Requirement: Keep the interface accessible and the existing server boundaries intact

The file picker, row removal, submit, retry, continuation and result links SHALL be keyboard accessible. Status changes and summary updates SHALL be available to assistive technology without announcing every transfer-progress event. Long filenames and all results SHALL remain usable at 320px, 390px and desktop widths. Existing uploader/admin/owner checks, per-file audit and ownership, size/parser limits, duplicate semantics and canonical Blob protection SHALL remain enforced by the server. Shared reservation limits SHALL follow `blob-processing-ownership`: unlimited by default, with 60 per account and 200 application-wide per 24-hour fixed window only when enabled. The ten-file picker limit SHALL NOT be presented as a daily allowance. This browser capability SHALL NOT depend on desktop enablement or alter desktop routes or DTOs; the shared quota increase SHALL apply to both channels.

#### Scenario: Long filenames on a small screen

- **WHEN** several long filenames and mixed results are displayed at 320px width
- **THEN** filenames, statuses and game/retry controls remain understandable and operable without page-level horizontal overflow

#### Scenario: Desktop uploads are disabled

- **WHEN** desktop functionality is disabled and an authorized browser user submits a batch
- **THEN** the browser uses its existing session and endpoints independently, with a separate binding and audit lifecycle for every attempted file

#### Scenario: Unauthorized caller bypasses the screen

- **WHEN** a viewer or unauthenticated caller invokes a browser upload endpoint directly
- **THEN** existing endpoint guards reject the operation regardless of the new queue UI
