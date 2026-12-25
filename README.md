# Multition API

Backend NestJS trên Express adapter, Node.js 24, TypeScript và Prisma ORM 7. Compose dùng PostgreSQL 18 cho local. Swagger mô tả các route health, readiness, hồ sơ/onboarding, cuộc thi, đội, bài tuyển, ứng tuyển, chat và thông báo đã hiện thực.

Xem [AGENTS.md](AGENTS.md) khi bắt đầu issue với agent. Tài liệu [khai báo AI của backend](AI_ASSISTANCE.md) ghi phạm vi mã nguồn và kiểm chứng theo từng hạng mục Assignment 3.

## Chạy local

Khởi động PostgreSQL từ repo infra.

```bash
cd ../multition-infra
cp .env.example .env
docker compose -f compose.dev.yaml up -d postgres
cd ../multition-api
cp .env.example .env
npm ci
npm run db:generate
npm run db:migrate:prod
npm run db:seed
npm run dev
```

Cách dựng DB trống, bảng ràng buộc và ID demo nằm ở [prisma/SEED.md](prisma/SEED.md). Các chỗ schema khác EERD và chưa khớp OpenAPI nằm ở [prisma/EERD-CHANGES.md](prisma/EERD-CHANGES.md).

| URL local | Vai trò |
| --- | --- |
| `http://localhost:4000/health` | Kiểm tra API |
| `http://localhost:4000/ready` | Kiểm tra API kết nối được với PostgreSQL |
| `http://localhost:4000/api-docs` | Swagger UI của API đang chạy |

## Xác thực Supabase

- Đặt `SUPABASE_URL` là URL HTTPS của project. NestJS lấy khóa công khai tại `/auth/v1/.well-known/jwks.json` và kiểm tra chữ ký `ES256` hoặc `RS256`, issuer, audience `authenticated`, thời hạn và subject. [Supabase signing keys](https://supabase.com/docs/guides/auth/signing-keys)
- `ADMIN_USER_IDS` nhận danh sách UUID `sub` phân tách bằng dấu phẩy. Để trống nếu môi trường chưa có người quản trị.
- Module chứa endpoint cần đăng nhập import `AuthModule`, đặt `@UseGuards(SupabaseAuthGuard)` và đọc `req.auth` từ `AuthenticatedRequest`. Controller quản trị kiểm tra `req.auth.canModerateCompetitions`; các quyền còn lại do service nghiệp vụ quyết định.
- `GET /v1/me` lấy hồ sơ và metadata CV hiện hành theo `sub` đã xác minh. Nếu chưa onboarding, response có `profile: null` và `cv: null`. `PUT /v1/me/profile` chỉ cần `SupabaseAuthGuard` để tài khoản mới lưu hồ sơ được.

## API hồ sơ và onboarding

- `PUT /v1/me/profile`: tạo hồ sơ bằng `sub` của người gọi, hoặc thay thế toàn bộ
  phần hồ sơ editable. Tạo lần đầu trả `201`, cập nhật trả `200`; không cần
  `Idempotency-Key`. Hai yêu cầu đầu tiên đồng thời chỉ tạo một hồ sơ.
- `GET /v1/profiles/{userId}`: đọc hồ sơ năng lực của một thành viên theo UUID,
  yêu cầu người gọi đã hoàn tất onboarding. Không có hồ sơ trả `404`; ID sai
  định dạng trả `400`.

Payload ghi phải có đủ `displayName`, `school`, `bio`, `desiredRole`,
`availability`, `goal`, `skills`, `interests` và `evidence`. Chỉ tên hiển thị
là nội dung tối thiểu để onboarding; các trường nullable gửi `null`, các danh
sách có thể gửi `[]`. Chuỗi được trim trước validation. Kỹ năng không trùng
nhau, tối đa 12 mục; minh chứng tối đa 8 mục với URL HTTPS. Lịch rảnh phải có
đủ mode và khoảng giờ từ 0 đến 168, tối thiểu không vượt tối đa.

Hồ sơ và các danh sách được thay thế trong cùng transaction; thứ tự kỹ năng
và minh chứng được giữ lại. Cập nhật hồ sơ không đổi avatar, CV hoặc consent.
`GET /v1/me` và API hồ sơ thành viên dùng chung mapper, đọc một snapshot nhất quán.
Hồ sơ thành viên không trả email, auth claims hoặc metadata CV riêng tư.

```bash
curl -X PUT -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"displayName":"Nguyễn An","school":null,"bio":null,"desiredRole":null,"availability":null,"goal":null,"skills":[],"interests":[],"evidence":[]}' \
  'http://localhost:4000/v1/me/profile'
```

Ví dụ PUT thay đổi hồ sơ của tài khoản đang đăng nhập; thử trên tài khoản local/test.
Swagger tại `/api-docs` mô tả đầy đủ payload và response. Kiểm thử riêng bằng
`npm test -- test/profiles.test.ts` với `DATABASE_URL` local/test và quyền
`CREATE DATABASE`; file test tự tạo DB riêng, chạy migration và seed rồi dọn DB
sau khi kết thúc, chỉ giả lập bộ xác minh token.

## CV riêng tư trên R2

Các endpoint yêu cầu access token và hồ sơ hoàn tất:

| Endpoint | Hành vi |
| --- | --- |
| `PUT /v1/me/cv` | Upload một PDF hoặc thay CV hiện hành. |
| `DELETE /v1/me/cv/{cvId}` | Gỡ đúng phiên bản thuộc người gọi; trả `204`, kể cả ID không còn hiện hành. |
| `POST /v1/me/cv/download-link` | Cấp link GET cho CV hiện hành của chính mình. |
| `PUT /v1/applications/{applicationId}/cv-sharing` | Chủ đơn gửi `{"cvId":"..."}` để chia sẻ hoặc `{"cvId":null}` để thu hồi. |
| `POST /v1/applications/{applicationId}/cv-download-link` | Kiểm tra lại quyền và cấp link tới file đang chia sẻ cho đơn. |

### Cấu hình và upload

Đặt đủ `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` và `R2_SECRET_ACCESS_KEY`
trong môi trường backend theo `.env.example`. Bucket phải private; credential
giới hạn trong bucket với quyền đọc/ghi/xóa object. Khi chạy API bằng container,
phải truyền bốn biến vào container; file `.env` trên host không tự được Compose
chuyển vào. Không đưa credential lên Git hoặc gửi vào request từ mobile.

`StorageModule` export `R2StorageService` để các module dùng chung một S3 client
với endpoint R2 và credential tĩnh. Cấu hình được kiểm tra khi storage được dùng;
thiếu/sai cấu hình trả `503 SERVICE_UNAVAILABLE` cho thao tác cần storage, không
chặn các API khác khởi động. Không tự tạo bucket hoặc thay cấu hình Cloudflare.

Upload dùng multipart với đúng một phần `file`, MIME `application/pdf`,
không rỗng và tối đa **5.000.000 byte**. API nhận dạng PDF từ bytes; đây không
phải kiểm định toàn bộ cấu trúc PDF hoặc quét mã độc. Tên file được giữ riêng
trong metadata, tối đa 255 ký tự theo cột DB; object key chỉ chứa các UUID,
không dùng tên file. Không yêu cầu phần mở rộng `.pdf` nếu nội dung và MIME đúng.

```bash
curl -X PUT -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Idempotency-Key: $UPLOAD_KEY" \
  -F 'file=@synthetic.pdf;type=application/pdf' \
  'http://localhost:4000/v1/me/cv'
```

Mỗi hành động upload dùng một UUID `UPLOAD_KEY`. Lần tạo CV hiện hành trả `201`;
thay CV trả `200`. Retry cùng key, tên file và bytes trả `200` nếu phiên bản đó
còn hiện hành, không upload lại; sau khi thay/gỡ trả `409 CV_NOT_CURRENT`.
Đổi tên hoặc bytes nhưng giữ key trả `409 IDEMPOTENCY_KEY_REUSED`.
Hai request cùng key có thể tạo hai object tạm, nhưng chỉ công nhận một kết quả
DB; object thừa được dọn nếu xác định an toàn.

### Vòng đời, consent và quyền tải

Upload R2 nằm ngoài transaction. Sau khi upload thành công, transaction khóa
profile rồi CV để retire phiên bản cũ, tạo metadata mới và ghi kết quả idempotency
cùng nhau. Upload lỗi hoặc DB rollback không thay CV/consent đang có.
API chỉ thử xóa file cũ sau khi commit; lỗi cleanup không đảo ngược CV mới.

Thay/gỡ CV thu hồi hiệu lực mọi chia sẻ tới phiên bản cũ bằng `retiredAt`.
`application.cvId` có thể giữ tham chiếu lịch sử, nhưng `cvShared` và quyền cấp
link đều kiểm tra CV chưa retired. Không kích hoạt lại ID cũ hoặc tự chia sẻ CV
mới. Thu hồi riêng một đơn đặt `cvId = null`, không tác động các đơn khác.
Chỉ sửa consent của đơn đang chờ trên bài còn tuyển; xử lý hết hạn dùng lại
giao dịch và notification writer hiện có.

Chủ đơn được mở file đang chia sẻ còn hiệu lực. Trưởng đội hiện tại chỉ được
cấp link khi đơn `PENDING`, bài còn mở/chưa hết hạn và consent còn hiệu lực.
Không có CV hoặc không có quyền tải trả `404`. Link GET có chữ ký tối đa
120 giây và `expiresAt` khớp thời điểm ký. Thu hồi chặn cấp link mới; link
đã cấp có thể dùng tới khi hết hạn nếu object vẫn còn tồn tại. Không đưa URL ký,
token, tên file hoặc nội dung CV vào log, notification hay cache lâu dài.

### Cleanup và phục hồi sau lỗi

Khi kết quả commit không rõ, API lấy lại khóa profile và kiểm tra metadata
trước khi dọn candidate. Nếu DB không kiểm tra được, giữ object và ghi cảnh báo
chỉ chứa `cvId`; không xóa file chỉ vì transaction báo lỗi. Gửi lại DELETE ID
retired của chính mình có thể thử dọn lại object đã xóa thất bại.

Tiến trình chết giữa upload và ghi DB có thể để lại object không có metadata.
Không có worker dọn tự động. Công cụ đối soát chỉ xét key hợp lệ trong namespace
`cv/`, giữ file hiện hành và giữ nguyên metadata retired:

```bash
# Chỉ báo số lượng; không xóa object.
node --import tsx scripts/reconcile-cv-storage.ts
```

Trước khi chạy apply:

1. Xác nhận `DATABASE_URL` và bucket R2 thuộc **cùng môi trường**. DB test/dev
   không được dùng để kết luận object trên bucket production là orphan.
2. Dừng mọi API replica/job có thể ghi CV, rồi đợi request đang chạy kết thúc.
3. Review dry-run và duyệt phạm vi xóa trước khi tiếp tục. Cờ `--writes-paused`
   là xác nhận của người vận hành, không tự dừng hoặc kiểm tra các tiến trình.
4. Chạy apply trong môi trường bảo trì:

```bash
node --import tsx scripts/reconcile-cv-storage.ts --apply --writes-paused
```

Không chạy apply khi upload vẫn hoạt động; object chưa có metadata có thể là
upload đang chạy. Lỗi đọc DB dừng quy trình, không xóa object chưa xác minh.
Lỗi xóa được đếm trong `failed` và trả exit code khác 0 để thử lại sau.

### Kiểm chứng tích hợp

`test/cv.test.ts` dùng HTTP, PostgreSQL riêng với migration/seed và storage giả
để kiểm tra retry, rollback, consent, quyền và concurrency. `test/r2-storage.test.ts`
kiểm tra cấu hình/lời gọi SDK; `test/idempotency-preflight.test.ts` kiểm tra phần
mở rộng helper dùng chung.

Test R2 thật chỉ chạy khi chủ động bật cờ, dùng PDF tổng hợp và DB test riêng,
chỉ dọn namespace của tài khoản test ngẫu nhiên:

```bash
RUN_R2_CV_TEST=true npm test -- test/cv-r2.test.ts
```

Không dùng CV thật. Kiểm tra truy cập không ký qua S3 endpoint không thay thế
việc xác nhận **Public Development URL** tắt và **Custom Domains** không public
trong Cloudflare Dashboard; xem `multition-infra/storage/r2.md`.

## Dùng chung cho endpoint MVP

- **Lỗi HTTP.** Dùng [`ApiProblem`](src/http/api-problem.ts) với mã nghiệp vụ trong OpenAPI. Bộ lọc chuyển lỗi của `/v1` sang `application/problem+json`, dùng chung ID với header `X-Request-ID`. Dùng `ParseUUIDPipe` cho ID trên đường dẫn để trả `400 INVALID_REQUEST`. DTO không đạt validation trả `422 VALIDATION_FAILED` cùng đường dẫn trường như `post.closesAt`.
- **Hồ sơ và quyền.** Module nghiệp vụ import `AuthModule` và `DatabaseModule`, áp dụng `@UseGuards(SupabaseAuthGuard, ProfileRequiredGuard)` cho các endpoint yêu cầu onboarding. Service kiểm tra quyền đội, hội thoại hoặc tài nguyên trong thao tác nghiệp vụ.
- **Phân trang.** Gọi [`createCursorPage`](src/http/cursor-page.ts) với `cursor`, `limit`, tên danh sách, ID tài khoản hiện tại và tham số lọc đã chuẩn hóa. Query Prisma dùng `page.take` và giới hạn theo `page.after` với thứ tự ghi trong OpenAPI. `page.finish` lấy mốc từ dòng cuối trả về. Ví dụ truy vấn chat trong [test phân trang](test/database-chat.test.ts) sắp xếp theo `createdAt` rồi `id`. Kiểm tra quyền truy cập và giới hạn phạm vi dữ liệu ở mỗi trang.
- **Retry với cùng key.** Import `IdempotencyModule` và gọi [`IdempotencyService.execute`](src/idempotency/idempotency.service.ts) với `userId` đã xác thực, HTTP method, đường dẫn cụ thể và header `Idempotency-Key`. Tính dấu vân tay từ JSON đã giải mã hoặc từ tên và nội dung tệp. Callback `write` dùng transaction được truyền vào cho bản ghi nghiệp vụ và thông báo. Callback `replay` kiểm tra lại quyền và đọc kết quả hiện tại. Controller trả status `201` hoặc `200` theo kết quả thực thi. [Test gửi lại tin nhắn](test/idempotency.test.ts)
- **Thông báo.** Gọi [`recordNotifications(tx, items)`](src/notifications/record-notifications.ts) trong transaction nghiệp vụ, mỗi mục gồm người nhận, người thực hiện, `type` và đúng một nguồn (`applicationId`, `chatRequestId`, `messageId` hoặc `recruitmentPostId`) khớp loại. Gọi lại cho cùng sự kiện không tạo bản trùng, và hàm bỏ qua thông báo gửi cho chính người thực hiện. Với quyết định xác minh, từ chối hoặc gộp cuộc thi, gọi [`recordCompetitionDecisionNotifications(tx, { teamIds, type, actorId })`](src/notifications/record-competition-decision.ts) sau khi đã đóng bài và đơn: hàm tìm trưởng đội hiện tại và bài gần nhất của từng đội.
- **Swagger.** Script `contracts:generate` chạy bằng `tsx` nên không có decorator metadata. Khai báo tham số và body bằng `@ApiParam`, `@ApiQuery`, `@ApiBody` để `openapi.json` có đủ tham số, theo mẫu [src/messaging/swagger.ts](src/messaging/swagger.ts).

## API đọc cuộc thi

- `GET /v1/competitions`: danh sách cuộc thi đã xác minh, hỗ trợ tìm kiếm,
  lọc lĩnh vực, cuộc thi nổi bật và phân trang.
- `GET /v1/competitions/{competitionId}`: chi tiết cuộc thi đã xác minh.

Người gọi cần access token Supabase hợp lệ và hồ sơ `user_profile`
có `userId` trùng với `sub` của token. Hồ sơ seed chưa được gắn sẵn
với tài khoản Supabase thật; xem [dữ liệu demo](prisma/SEED.md).

```bash
curl -H "Authorization: Bearer $ACCESS_TOKEN" \
  'http://localhost:4000/v1/competitions?featured=true&category=TECHNOLOGY'
```

Thử các endpoint tại `/api-docs`. Tham số và response của API đang chạy
được mô tả trong Swagger; quy tắc nghiệp vụ nằm trong
[hợp đồng API MVP](openapi/MVP-CONTRACT.md).

## API đề xuất và xác minh dành cho admin

- `GET /v1/admin/competitions`: danh sách cuộc thi `PENDING_VERIFICATION`,
  sắp theo thời điểm tạo rồi ID tăng dần; hỗ trợ `cursor` và `limit` (mặc định 20, tối đa 50).
- `GET /v1/admin/competitions/{competitionId}`: xem cuộc thi ở mọi trạng thái,
  gồm lý do từ chối, ID đích khi đã gộp và bài tuyển gần nhất còn liên kết.

Các endpoint yêu cầu hồ sơ hoàn tất và tài khoản có `sub` thuộc `ADMIN_USER_IDS`
của backend. Tài khoản thường nhận `403 FORBIDDEN`.
`latestRecruitmentPost` tính trên mọi đội của cuộc thi, kể cả bài đã đóng;
nếu chưa có bài thì trả `null`. Các thao tác đọc không cập nhật trạng thái dữ liệu.

Ví dụ xem đề xuất Lá Xanh trong dữ liệu demo bằng phiên admin:

```bash
curl -H "Authorization: Bearer $ADMIN_ACCESS_TOKEN" \
  'http://localhost:4000/v1/admin/competitions/c1000000-0000-4000-8000-000000000005'
```

`PATCH /v1/admin/competitions/{competitionId}` hỗ trợ:

- `VERIFY`: xác minh bản đang chờ, có thể kèm `changes` để sửa thông tin cùng lúc.
- `UPDATE`: sửa cuộc thi đã xác minh; bắt buộc có `changes`.
- `MERGE`: gộp bản đang chờ vào `canonicalCompetitionId` đã xác minh, giữ nguyên
  ID đội, bài, đơn, membership và hội thoại. Thông tin cuộc thi trên bài/đơn đọc theo đội ở đích.
- `REJECT`: từ chối bản đang chờ, bắt buộc có `reason`. Bài còn mở và đơn đang chờ
  đóng với `COMPETITION_REJECTED`; giữ nguyên đội, membership và hội thoại.

Trường trong `changes` bị lược bỏ được giữ nguyên; các trường nullable có thể xóa
bằng `null`. URL nguồn phải là HTTPS và không trùng URL chuẩn hóa của một cuộc thi
đang chờ hoặc đã xác minh khác. Giới hạn quy mô phải phù hợp với các đội hiện có.

Các thay đổi cuộc thi, bài, đơn và thông báo ghi trong cùng transaction.
Bài đã hết hạn được xử lý trước, giữ lý do `POST_EXPIRED` và thời điểm kết thúc đơn
bằng `closesAt`. Trưởng đội nhận thông báo xác minh/gộp/từ chối trỏ tới bài gần nhất
của đội; ứng viên nhận thông báo cho các đơn bị đóng.

Gửi lại quyết định khớp trạng thái và kết quả đang lưu trả `200`, không ghi lặp
hiệu ứng. Quyết định mâu thuẫn trả `409 COMPETITION_REVIEW_RESOLVED`; muốn sửa
cuộc thi đã xác minh phải dùng `UPDATE`. PATCH không yêu cầu `Idempotency-Key`.

Khi gộp, nếu trưởng đội đã có membership đang hiệu lực ở đích hoặc quy mô đội
không phù hợp, mặc định trả `409 COMPETITION_MERGE_CONFLICT` và chưa ghi thay đổi.
Admin có thể gửi lại với `closeConflictingTeams: true`: đội phù hợp được chuyển;
đội xung đột ở lại nguồn, đóng bài/đơn còn chờ với `COMPETITION_MERGE_CONFLICT`.
Nguồn chuyển thành `MERGED` và lưu ID đích. Các đơn bị ảnh hưởng bởi membership
ở đích đóng với `ALREADY_IN_TEAM`; đơn đã kết thúc giữ nguyên kết quả.
Gửi lại cùng đích không chuyển đội hoặc ghi thông báo lần nữa.

```bash
curl -X PATCH -H "Authorization: Bearer $ADMIN_ACCESS_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"action":"VERIFY","changes":{"title":"Ý tưởng Xanh 2027"}}' \
  'http://localhost:4000/v1/admin/competitions/c1000000-0000-4000-8000-000000000005'
```

Các ví dụ ghi thay đổi dữ liệu; chỉ thử trên DB local/test.

## API đọc bài tuyển

- `GET /v1/recruitment-posts`: tìm bài còn tuyển theo `q` hoặc lọc theo
  `competitionId`, hỗ trợ phân trang.
- `GET /v1/recruitment-posts/{postId}`: chi tiết bài và khả năng ứng tuyển
  của tài khoản hiện tại; bài đã dừng tuyển vẫn xem được.

Các endpoint yêu cầu access token và hồ sơ như API đọc cuộc thi.
Search có thể trả bài của cuộc thi đang chờ xác minh; riêng bộ lọc
`competitionId` chỉ nhận cuộc thi đã xác minh.

```bash
curl -H "Authorization: Bearer $ACCESS_TOKEN" \
  'http://localhost:4000/v1/recruitment-posts?competitionId=c1000000-0000-4000-8000-000000000002'

curl -H "Authorization: Bearer $ACCESS_TOKEN" \
  'http://localhost:4000/v1/recruitment-posts/b1000000-0000-4000-8000-000000000002'
```

Ví dụ dùng cuộc thi Imagine Cup và bài Nova trong [dữ liệu demo](prisma/SEED.md).
Trạng thái và số suất được tính tại thời điểm đọc, không ghi thay đổi xuống DB.
Chi tiết tham số và response nằm trong Swagger tại `/api-docs`.

## API đăng và quản lý bài tuyển

`POST /v1/recruitment-posts` nhận đúng một trong `teamId` và `newTeam`,
cùng dữ liệu `post`. Với đội hiện có, người gọi phải là trưởng đội.
`newTeam` nhận tên, quy mô mục tiêu và đúng một trong `competitionId`
đã xác minh hoặc `competitionProposal`. API tạo đội, tư cách trưởng đội,
hội thoại đội và bài đầu tiên trong cùng giao dịch; các đơn khác còn chờ
của người gọi trong cùng cuộc thi đóng với `ALREADY_IN_TEAM`.

Đề xuất trùng URL chuẩn hóa với bản đang chờ dùng lại ID và giữ thông tin gốc.
Nếu URL thuộc cuộc thi đã xác minh, API trả `409 COMPETITION_ALREADY_EXISTS`
kèm ID để chọn lại. Bài của đề xuất đang chờ lên Search ngay, nhưng cuộc thi
chưa xuất hiện trong danh mục.

Mỗi lần đăng cần một UUID `Idempotency-Key`. Khi mất kết nối, gửi lại cùng
key và payload trong cửa sổ 24 giờ: lần đầu trả `201` kèm `Location`,
lần gửi lại trả `200` với bài hiện tại, không tạo thêm đội hoặc hội thoại.
Payload khác dùng lại key trả `409 IDEMPOTENCY_KEY_REUSED`; yêu cầu trùng
đang xử lý trả `409 REQUEST_IN_PROGRESS`.

Số suất đăng không vượt quy mô mục tiêu trừ thành viên hiện tại (gồm trưởng đội)
và suất chưa lấp của các bài còn mở, còn hạn. Các thao tác đăng và sửa cùng đội
dùng chung khóa giao dịch để tránh vượt hạn mức khi gửi đồng thời.

- `PATCH /v1/recruitment-posts/{postId}`: cập nhật bài đang mở. Trường bị
  lược bỏ được giữ nguyên; `goal: null` xóa mục tiêu. Vai trò và số suất
  không được thay đổi sau khi bài đã có đơn, kể cả đơn đã kết thúc.
- `POST /v1/recruitment-posts/{postId}/close`: đóng bài và các đơn đang chờ
  trong cùng giao dịch. Gửi lại yêu cầu đóng thủ công trả trạng thái hiện tại.

Chỉ trưởng đội hiện tại được thực hiện. Số suất mới phải nằm trong hạn mức
của đội sau khi tính thành viên hiện tại và các bài còn tuyển khác.
Bài hết hạn không thể sửa hoặc đóng thủ công; API xử lý hết hạn cùng các đơn
liên quan rồi trả `409 POST_NOT_OPEN`.

Ví dụ sửa bài Nova bằng tài khoản trưởng đội trong DB:

```bash
curl -X PATCH -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"description":"Cập nhật nội dung tuyển thành viên."}' \
  'http://localhost:4000/v1/recruitment-posts/b1000000-0000-4000-8000-000000000002'
```

Các thao tác này thay đổi dữ liệu; thử trên DB local/test.
Swagger tại `/api-docs` mô tả đầy đủ payload và response quản lý bài.

## API đọc đội và lịch sử tuyển

- `GET /v1/me/teams` trả đội mà người gọi đang tham gia. Dùng `role=CAPTAIN` để chọn đội có thể đăng tuyển và `competitionId` để giới hạn theo cuộc thi.
- `GET /v1/teams/{teamId}` trả đội hình hiện tại, ID hội thoại và hạn mức đăng thêm cho thành viên của đội.
- `GET /v1/teams/{teamId}/recruitment-posts` trả các bài hiện tại và lịch sử cho trưởng đội, có bộ lọc `status`, phân trang và số đơn chờ. Bài qua hạn xuất hiện với trạng thái hiệu lực `EXPIRED`.

Các endpoint đọc phù hợp với màn **Đội & bài đăng của tôi** trên mobile. Mỗi lần đọc kiểm tra lại tư cách thành viên theo dữ liệu hiện tại.

## API nộp và theo dõi đơn

- `POST /v1/recruitment-posts/{postId}/applications`: nộp đơn với JSON object
  gồm `message` và `cvId` tùy chọn; gửi `{}` nếu không có lời nhắn hoặc CV.
  Cuộc thi đang chờ xác minh vẫn nhận đơn. Nộp đơn chưa chiếm suất hoặc tạo membership.
- `GET /v1/me/applications`: các đơn của người gọi, gồm cả lịch sử.
- `GET /v1/recruitment-posts/{postId}/applications`: các đơn đến, chỉ trưởng đội hiện tại.
- `GET /v1/applications/{applicationId}`: chi tiết cho chủ đơn hoặc trưởng đội hiện tại;
  tài khoản khác nhận `404`.

Các endpoint yêu cầu access token và hồ sơ. Hai danh sách hỗ trợ `status`,
`cursor`, `limit` (mặc định 20, tối đa 50), mới nhất trước rồi ID giảm dần.
Đọc và lọc dùng trạng thái hiệu lực: đơn đang chờ trên bài quá hạn hiển thị
`CLOSED` / `POST_EXPIRED`, với `resolvedAt` bằng hạn bài, không ghi DB khi đọc.

Nộp đơn cần UUID `Idempotency-Key`: lần đầu trả `201` kèm `Location`;
gửi lại cùng key và payload trả `200` với đơn hiện tại, không lặp thông báo.
Mỗi người có tối đa một đơn đang chờ cho mỗi bài. Thành viên đã kết thúc tư cách
tham gia có thể nộp đơn mới vào bài còn nhận đơn. Backend giữ đơn lịch sử và dùng
`membershipEndedAt` để app hiển thị khi lượt tham gia của đơn đã kết thúc.
Thứ tự lỗi là `APPLICATION_EXISTS` (kèm ID đơn), `ALREADY_IN_TEAM`, rồi `POST_NOT_OPEN`.
Đơn và thông báo `APPLICATION_SUBMITTED` cho trưởng đội được ghi cùng giao dịch.

`cvId` phải là CV hiện hành của người nộp; bỏ trường hoặc gửi `null` không cấp
quyền chia sẻ. Response không chứa khóa lưu trữ hoặc metadata tệp riêng tư.
`cvShared` phản ánh consent với tệp còn hiệu lực; `canDownloadCv` xét thêm người
đọc và trạng thái đơn/bài. Chủ đơn có thể truy cập CV đã chia sẻ còn hiệu lực,
còn trưởng đội chỉ được khi đơn đang chờ và bài còn tuyển.
API upload, thay/gỡ CV, thay consent và cấp link R2 được mô tả ở mục CV riêng tư.

Để thử bằng dữ liệu demo, dùng Giang nộp đơn không CV vào bài
`b1000000-0000-4000-8000-000000000003`; Hà là trưởng đội nhận đơn.
Các tài khoản demo cần được ánh xạ với phiên xác thực khi thử HTTP thủ công;
xem [prisma/SEED.md](prisma/SEED.md).

## API rút và xét đơn

- `POST /v1/applications/{applicationId}/withdraw`: chỉ chủ đơn được rút.
- `POST /v1/applications/{applicationId}/decision` với `{"decision":"ACCEPT"}`
  hoặc `{"decision":"REJECT"}`: chỉ trưởng đội hiện tại được quyết định.

Hai endpoint trả `200` với đơn hiện tại. Không cần `Idempotency-Key`: gửi lại
cùng quyết định giữ kết quả và không lặp thông báo/membership; quyết định khác
trạng thái cuối trả `409 APPLICATION_NOT_PENDING`. Người có quyền đọc nhưng
không có quyền thao tác nhận `403`; tài khoản ngoài quyền đọc nhận `404`.

Chỉ xử lý đơn `PENDING` trên bài còn mở, còn hạn. Rút và từ chối được phép khi
cuộc thi đang chờ xác minh. ACCEPT yêu cầu `VERIFIED`, nếu không trả
`COMPETITION_NOT_VERIFIED` mà không thay đổi đơn hoặc suất. Bài hết hạn được
xử lý trước quyết định mới: đóng đơn với `POST_EXPIRED`, ghi thông báo cùng
giao dịch và trả `APPLICATION_NOT_PENDING`; `resolvedAt` giữ đúng `closesAt`.

ACCEPT kiểm tra membership đang hiệu lực, suất bài và tổng thành viên trước
khi tạo membership và tăng `slotsFilled`. Bài đủ suất chuyển `FILLED`, các đơn
còn chờ của bài đóng với `POST_FILLED`. Các đơn khác còn chờ của ứng viên trong
cùng cuộc thi đóng với `ALREADY_IN_TEAM`; bài đã quá hạn được xử lý trước để
giữ đúng lý do và thời điểm hết hạn. Lịch sử quyết định không bị ghi đè.

Membership mới cấp quyền đọc/gửi trong hội thoại đội hiện có, không tạo thêm chat.
Đơn, membership, suất và thông báo được ghi nguyên tử. Giao dịch khóa cuộc thi
trước rồi các đội/bài bị ảnh hưởng theo thứ tự ID; quyết định trong cùng cuộc thi
được xử lý lần lượt để phối hợp với đăng tuyển, nộp đơn và admin.

## API rời đội và loại thành viên

`DELETE /v1/teams/{teamId}/members/{membershipId}` trả `204` không có body.
Thành viên thường được kết thúc membership của chính mình; trưởng đội hiện tại
được loại thành viên khác. Trưởng đội không thể tự rời (`CAPTAIN_CANNOT_LEAVE`).
Thành viên thường thao tác trên người khác nhận `403`; membership không tồn tại,
không thuộc đội trong đường dẫn hoặc ngoài quyền truy cập nhận `404`.

Endpoint chỉ đặt `endedAt` trên đúng lượt tham gia, giữ nguyên đơn ACCEPTED,
tin nhắn và thông báo đã ghi. Không cần `Idempotency-Key`: chủ membership hoặc
trưởng đội hiện tại gửi lại cùng ID nhận `204`, giữ thời điểm kết thúc đầu tiên.
Replay ID cũ không kết thúc một membership mới của cùng người.

Sau khi hoàn tất, người đã rời không còn quyền đọc/gửi chat đội, kể cả gửi lại
tin bằng key cũ. Transaction khóa đội trước rồi membership, phối hợp với khóa
`FOR SHARE` của thao tác gửi tin hiện có. Thành viên hiện tại vẫn đọc được lịch sử.

`confirmedMemberCount` giảm và hạn mức tuyển được tính lại theo đội hình hiện tại.
`slotsFilled` vẫn đếm các lượt duyệt trong lịch sử, không giảm khi rời đội;
bài đã FILLED không tự mở lại. Trưởng đội có thể đăng bài mới trong hạn mức.
Người đã rời có thể nộp đơn trên bài khác và được nhận lại theo quy tắc hiện có,
nhưng không nộp lại được trên bài đã có đơn trong lịch sử.

## API chat và thông báo

- **Chat đội.** `GET /v1/conversations?kind=TEAM`, `GET /v1/conversations/{id}`, `GET`/`POST /v1/conversations/{id}/messages` dùng chung với chat 1–1. Chỉ thành viên có membership `ended_at IS NULL` đọc và gửi được; người đã rời nhận `404`, kể cả khi gửi lại cùng `Idempotency-Key`, còn tin đã gửi vẫn trong lịch sử của đội. Gửi tin khóa membership `FOR SHARE`, nên thao tác rời đội chờ tin đang ghi xong.
- **`GET /v1/notifications?unreadOnly&cursor&limit`.** Mới nhất trước. `unreadCount` là tổng chưa đọc của cả hộp. `target` cho app mở màn tương ứng: đơn → `APPLICATION`, yêu cầu chat mới → `CHAT_REQUEST`, yêu cầu được chấp nhận và tin nhắn → `CONVERSATION`, quyết định về cuộc thi → `RECRUITMENT_POST`. Thông báo vẫn hiện khi người nhận đã mất quyền vào đích.
- **`PATCH /v1/notifications/{id}`** với `{"read": true}`. Gọi lại giữ `readAt` đầu tiên; thông báo của người khác trả `404`.

```bash
curl -H "Authorization: Bearer $ACCESS_TOKEN" 'http://localhost:4000/v1/notifications?unreadOnly=true'
curl -X PATCH -H "Authorization: Bearer $ACCESS_TOKEN" -H 'Content-Type: application/json' \
  -d '{"read":true}' 'http://localhost:4000/v1/notifications/ce000000-0000-4000-8000-000000000001'
```

Ví dụ trên là thông báo đơn mới của Bình trong [dữ liệu demo](prisma/SEED.md). `PATCH` đổi dữ liệu demo; chạy `npm run db:seed` để đưa thông báo về chưa đọc trước khi chạy test. Test ghi dữ liệu dùng hồ sơ tạm và đội tạm trong [test/helpers](test/helpers/team.ts), không đổi dữ liệu seed.

## Schema, OpenAPI và kiểm thử

- [Hợp đồng API MVP v1](openapi/MVP-CONTRACT.md) ghi các endpoint, quyền và ca nghiệm thu theo nghiệp vụ đã chốt. [OpenAPI YAML của MVP](openapi/mvp-v1.yaml)
- Thêm model trong `prisma/schema.prisma` rồi dùng `npm run db:migrate -- --name <ten-migration>` với database dev. Commit các migration được tạo trong `prisma/migrations/`. CHECK, partial unique index và hàm SQL được viết tay trong migration. Sau khi migrate, chạy `npm run db:drift` để xác nhận schema và DB khớp nhau.
- Với database đã chạy scaffold SQL cũ, kiểm tra schema và dữ liệu trước khi áp dụng migration mới. Các tệp SQL cũ có trong Git history. Nhóm dùng Prisma Migrate cho schema nghiệp vụ.
- `npm run contracts:check` kiểm tra contract MVP và bản OpenAPI xuất từ controller NestJS. Commit `openapi/openapi.json` và types sinh trong `openapi/generated/`. `npm run contracts:sync` cập nhật cả `mvp-v1.d.ts` và `core-api.d.ts` bên mobile.
- Trần Nguyễn Kim Hoàng phụ trách module hồ sơ/CV, cuộc thi và admin, tuyển đội/ứng tuyển. Trương Hữu Quốc phụ trách Prisma, migrations, seed, chat và thông báo. Trần Nhật Bảo Anh phụ trách OpenAPI, nền tảng OAuth và tích hợp. [Phân công Assignment 3](https://github.com/Multition/multition-docs/blob/main/development/assignment-3-handoff.md)
- Chạy `npm run typecheck`, `npm test` và `npm run build`. Đặt `DATABASE_URL` trỏ vào database test để chạy kiểm tra readiness. CI tự cấp một PostgreSQL test riêng.
- `test/competitions.test.ts`, `test/competition-review.test.ts`, `test/recruitment-posts.test.ts`, `test/recruitment-post-publication.test.ts` và `test/recruitment-post-management.test.ts` kiểm tra API qua HTTP với PostgreSQL thật, chỉ giả lập bộ xác minh token. Mỗi file test tạo DB tạm, chạy migration và seed rồi dọn DB khi kết thúc, không ghi fixture vào DB dev. Tài khoản DB chạy test cần quyền `CREATE DATABASE`.
- Khi chạy cả bộ kiểm thử trên DB test mới, chạy `npm run db:migrate:prod` và `npm run db:seed` trước `npm test`; một số test nền dùng dữ liệu demo có sẵn. Không trỏ quy trình chuẩn bị DB test vào DB phát triển.

## Phát hành API

- GitHub Actions kiểm tra contract, test và build trước khi chạy thử runtime và migration image với PostgreSQL. Khi đã cấu hình hạ tầng phát hành, job deploy đẩy hai image đã kiểm chứng lên ECR và gọi AWS Systems Manager để triển khai lên EC2.
- Supabase Auth cấp token sau khi đăng nhập Google. NestJS xác thực token trước khi cấp quyền nghiệp vụ.
- Database cloud dùng Supabase PostgreSQL. Prisma chạy migration khi phát hành, sau đó kiểm tra `/ready`.
- Sau khi cập nhật biến môi trường EC2 hoặc CA PostgreSQL, chạy workflow **CI** từ `main`. Script tạo lại container theo cấu hình hiện tại dù commit giữ nguyên. Hash của metadata file được dùng để nhận biết thay đổi cấu hình.
- NestJS kết nối PostgreSQL bằng role sở hữu schema. Migration bật RLS cho các bảng nghiệp vụ và thu hồi quyền trên các bảng đó của `PUBLIC` và các role Supabase Data API. Tiếp tục áp dụng quy tắc này khi thêm bảng hoặc hàm SQL nghiệp vụ. [Phân quyền Supabase Data API](https://supabase.com/docs/guides/api/securing-your-api)
- Với Supabase Session pooler, đặt CA của dự án tại `/etc/multition/supabase-ca.crt` trên EC2, thuộc quyền quản lý của `root` và cho phép process trong container đọc. Script phát hành gắn CA ở chế độ chỉ đọc vào cả hai container. Thêm `sslmode=verify-full&sslrootcert=/etc/multition/supabase-ca.crt` vào `DATABASE_URL` của `api.env`. Dùng `sslmode=require&sslaccept=strict&sslcert=/etc/multition/supabase-ca.crt` cho URL trong `migrate.env` để Prisma Migrate kiểm tra chứng chỉ và hostname. [Tải CA từ Supabase Dashboard](https://supabase.com/docs/guides/platform/ssl-enforcement)
- CV lưu ở Cloudflare R2 private. API kiểm tra quyền theo đơn ứng tuyển và cấp link tải có thời hạn. Thông tin kết nối DB và quyền truy cập R2 nằm trong cấu hình backend.

Health và readiness trả `X-Multition-Revision` để xác nhận bản đang chạy. API gắn `X-Request-ID` vào phản hồi để đối chiếu với `req.id` trong log Pino.

[Kiến trúc Assignment 3](https://github.com/Multition/multition-docs/blob/main/architecture/assignment-3.md) · [Hạ tầng triển khai](https://github.com/Multition/multition-infra)
