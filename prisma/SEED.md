# Schema và dữ liệu demo

Tài liệu cho issue #5 **Schema và dữ liệu demo cho luồng khám phá** và #8 **Migrations và ràng buộc dữ liệu nghiệp vụ MVP**. Đọc trước khi viết API, hoặc khi cần ID cố định cho mobile và test.

## Dựng database trống

PostgreSQL local lấy từ `multition-infra` (PostgreSQL 18, giống CI).

```bash
cd ../multition-infra
cp .env.example .env
docker compose -f compose.dev.yaml up -d postgres
cd ../multition-api
cp .env.example .env
npm ci
npm run db:generate       # sinh Prisma Client vào src/generated/prisma
npm run db:migrate:prod   # prisma migrate deploy: áp dụng mọi migration lên DB trống
npm run db:seed           # ghi dữ liệu demo, chạy lại bao nhiêu lần cũng cho cùng kết quả
npm run db:drift          # kiểm tra DB đã migrate khớp schema.prisma: "No difference detected."
```

Dựng lại DB dev từ đầu, **xóa toàn bộ dữ liệu**: `npm run db:reset`. Lệnh chạy `prisma migrate reset --force` rồi seed. Khi agent AI gọi lệnh này, Prisma sẽ chặn để người dùng tự xác nhận.

Seed từ chối chạy khi `NODE_ENV=production`, trừ khi đặt `SEED_DEMO=true`.

## Bảng và ràng buộc

Các cột thêm khi ánh xạ EERD và vài trường chưa khớp OpenAPI được ghi trong [EERD-CHANGES.md](EERD-CHANGES.md).

`schema.prisma` có đủ 18 bảng của thiết kế. Migration `discovery_schema` tạo 11 bảng cho hồ sơ, CV, cuộc thi, đội, membership, bài tuyển và đơn. Migration `chat_notifications` thêm 7 bảng: yêu cầu chat, hội thoại cùng hai subtype (chat đội, chat 1–1), tin nhắn, thông báo và `idempotency_record`. Tên bảng và cột trong DB dùng `snake_case`, còn Prisma Client dùng `camelCase`.

Prisma không mô tả được CHECK, partial unique index, index theo biểu thức và hàm SQL, nên các phần này viết tay ở cuối mỗi `migration.sql` (mục "Ràng buộc viết tay"). `npm run db:drift` xác nhận Prisma không đòi xóa chúng.

| Quy tắc nghiệp vụ | Ràng buộc trong DB |
| --- | --- |
| Một đơn cho mỗi người và mỗi bài, kể cả sau khi rút | `UNIQUE (post_id, applicant_id)` |
| Một membership đang hiệu lực mỗi người trong mỗi cuộc thi | partial unique `(user_id, competition_id) WHERE ended_at IS NULL` |
| Membership đúng cuộc thi của đội, theo đội khi gộp cuộc thi | FK ghép `(team_id, competition_id) → team` có `ON UPDATE CASCADE` |
| Một trưởng đội đang hiệu lực mỗi đội | partial unique `(team_id) WHERE role='CAPTAIN' AND ended_at IS NULL` |
| `CAPTAIN` sinh từ thao tác tạo đội, `MEMBER` sinh từ đúng một đơn | CHECK `team_membership_source`, `UNIQUE (application_id)` |
| Không duyệt quá số suất | CHECK `0 <= slots_filled <= slots_total`. `FILLED` cần `slots_filled = slots_total`, `OPEN` cần còn suất |
| `closedReason` có giá trị khi và chỉ khi `CLOSED`, `resolvedAt` NULL khi và chỉ khi `PENDING` | CHECK trên `application` |
| CV đính kèm phải thuộc người nộp | FK ghép `(cv_id, applicant_id) → cv_document(cv_id, user_id)` |
| Mỗi hồ sơ có tối đa một CV hiện hành, PDF ≤ 5.000.000 byte | partial unique `(user_id) WHERE retired_at IS NULL`, CHECK kích thước |
| URL nguồn chuẩn hóa duy nhất trong `PENDING_VERIFICATION` và `VERIFIED` | partial unique `normalized_official_url` |
| `MERGED` khi và chỉ khi có `merged_into_competition_id`, `REJECTED` khi và chỉ khi có `review_reason` | CHECK trên `competition` |
| Lịch rảnh có đủ 3 trường hoặc để trống, giờ nằm trong 0–168 và min ≤ max | CHECK trên `user_profile` và `recruitment_post` |
| Mỗi cặp hồ sơ có tối đa một yêu cầu chat đang chờ hoặc một chat 1–1; `BLOCK` chặn cả hai chiều; sau `IGNORE` được gửi lại | unique theo `(LEAST(sender, recipient), GREATEST(…)) WHERE decision IS DISTINCT FROM 'IGNORE'` |
| Không gửi yêu cầu cho chính mình; `decision` và `decidedAt` cùng có hoặc cùng trống | CHECK trên `chat_request` |
| Mỗi đội đúng một chat đội | `UNIQUE (team_id)` trên `team_conversation`; giao dịch tạo đội tạo kèm chat |
| Hội thoại thuộc đúng một subtype theo `kind` | FK ghép `(conversation_id, kind)` và CHECK `kind` cố định ở mỗi subtype |
| Chat 1–1 mở từ đúng một yêu cầu, lời mở đầu được chép đúng một lần | `UNIQUE (request_id)` trên `direct_conversation`, `UNIQUE (opening_request_id)` trên `message` |
| Tin nhắn và lời mở đầu không rỗng, tối đa 2000 ký tự | CHECK `btrim(text) <> ''`, `varchar(2000)` |
| Thông báo có đúng một nguồn khớp loại | CHECK `notification_source_matches_type` |
| Không ghi trùng thông báo theo người nhận + loại + nguồn | unique `NULLS NOT DISTINCT` `notification_one_per_event` |
| Một kết quả cho mỗi `Idempotency-Key` theo người gọi, method và đường dẫn | khóa chính `(user_id, method, request_path, idempotency_key)`, CHECK method ghi và `expires_at > created_at` |

Các quy tắc sau còn do service kiểm tra trong giao dịch: đích của `MERGED` phải là `VERIFIED`; membership `MEMBER` trỏ tới đơn `ACCEPTED` của đúng người, thuộc bài của đúng đội; hạn mức `availableToPublish`; trạng thái hiệu lực `EXPIRED` (bài lưu `OPEN` có `closes_at <= now()`); chờ 24 giờ sau `IGNORE`; quyền đọc và gửi tin (membership đang hiệu lực cho chat đội, người gửi hoặc người nhận yêu cầu cho chat 1–1); người gửi lời mở đầu là người gửi yêu cầu; mỗi đội có ít nhất một chat đội (giao dịch tạo đội); thông báo trỏ tới bài gần nhất của đội khi xác minh, từ chối hoặc gộp.

### Điểm cần Hoàng dùng đúng

- **`slotsFilled` là cột lưu**, không đếm lại từ đơn. Giao dịch duyệt phải khóa dòng bài (`SELECT … FOR UPDATE`), tăng `slots_filled`, và nếu đủ suất thì chuyển `status = 'FILLED'` trong cùng câu `UPDATE`. Nếu không, CHECK sẽ trả lỗi `23514`. Hai lượt duyệt tranh suất cuối không thể cùng thành công.
- **URL cuộc thi**: mọi chỗ ghi `officialUrl` (đề xuất khi đăng bài, admin sửa) phải ghi kèm `normalizedOfficialUrl = normalizeOfficialUrl(url)` từ `src/lib/competition-url.ts`. Lỗi `23505` trên index `competition_active_official_url_key` tương ứng `409 COMPETITION_ALREADY_EXISTS`.
- **Tìm theo `q`**: dùng hàm SQL `multition_search_fold(text)` để bỏ dấu tiếng Việt (gồm đ → d) và chữ hoa, ví dụ `multition_search_fold(c.title) LIKE '%' || multition_search_fold($1) || '%'`. Escape `%`, `_` và `\` trong `$1` trước khi ghép.
- **Đọc cuộc thi của bài qua đội**: `recruitment_post → team → competition`. Bài và đơn không lưu `competition_id` nên gộp cuộc thi chỉ cần cập nhật `team.competition_id`.
- **Kỹ năng và minh chứng có `position`** để trả mảng theo thứ tự người dùng nhập. Sắp theo `position`.
- Ánh xạ lỗi DB: `23505` là unique (`APPLICATION_EXISTS`, `ALREADY_IN_TEAM`…), `23514` là CHECK, `23503` là FK.
- **Tạo đội ở bài đầu tiên** ghi trong cùng giao dịch: `team`, membership `CAPTAIN`, `conversation` (`kind = 'TEAM'`), `team_conversation`, bài tuyển và `idempotency_record`. Ghi `conversation` trước subtype. Khi gửi lại cùng key, trả bài đã tạo thay vì tạo đội thứ hai.
- **Ghi thông báo trong giao dịch nghiệp vụ** bằng `INSERT … ON CONFLICT DO NOTHING` (hoặc Prisma `createMany({ skipDuplicates: true })`). Unique `notification_one_per_event` bỏ qua lần ghi lặp nên retry hay hai thiết bị cùng thao tác chỉ tạo một thông báo. Chọn đúng một cột nguồn theo `type` (xem CHECK).

### Chat và chống lặp (Quốc)

- **Gửi yêu cầu chat**: `23505` trên `chat_request_one_open_per_pair` nghĩa là cặp đã có yêu cầu đang chờ (`CHAT_REQUEST_PENDING`), đã có chat 1–1 (`DIRECT_CONVERSATION_EXISTS`) hoặc đã bị chặn (`CHAT_UNAVAILABLE`). Đọc lại dòng còn hiệu lực của cặp để chọn mã và trả `resource`.
- **Chấp nhận yêu cầu** trong một giao dịch: cập nhật `decision`/`decided_at` khi còn `NULL`, tạo `conversation` (`DIRECT`), `direct_conversation`, tin nhắn lời mở đầu có `opening_request_id`, thông báo `CHAT_REQUEST_ACCEPTED`. Bấm chấp nhận lại gặp unique và trả kết quả đã lưu.
- **Idempotency**: ghi `idempotency_record` cùng giao dịch với thao tác thành công, `expires_at = now() + 24h`. Request trùng đang chạy chờ khóa chính rồi nhận `23505`; khi đó đọc bản ghi, so `request_hash` (khác thì `IDEMPOTENCY_KEY_REUSED`) và trả tài nguyên `result_kind`/`result_id` với `200`. Bản ghi hết hạn có thể xóa theo `expires_at`.

## ID demo

Mẫu ID là `<loại>000000-0000-4000-8000-<số thứ tự 12 chữ số>`. Các loại gồm `a1` hồ sơ, `c1` cuộc thi, `d1` đội, `d2` membership, `b1` bài tuyển, `e1` đơn, `f1` minh chứng, `cf` CV, `ca` hội thoại, `cb` yêu cầu chat, `cc` tin nhắn và `ce` thông báo. Trong code, import `DEMO_IDS` từ `prisma/demo-data.ts`.

### Cuộc thi

| ID | Cuộc thi | Trạng thái | Nổi bật | Dùng để kiểm tra |
| --- | --- | --- | --- | --- |
| `c1000000-0000-4000-8000-000000000001` | ICPC | VERIFIED | có | Home, tab Cuộc thi, quy mô 3–3 |
| `c1000000-0000-4000-8000-000000000002` | Imagine Cup | VERIFIED | có | Chi tiết có hai đội đang tuyển: Nova và Orbit |
| `c1000000-0000-4000-8000-000000000003` | Hult Prize | VERIFIED | có | Lĩnh vực `BUSINESS` |
| `c1000000-0000-4000-8000-000000000004` | NASA Space Apps Challenge | VERIFIED | không | Không có trên Home (`featured=false`), bài đã quá hạn |
| `c1000000-0000-4000-8000-000000000005` | Cuộc thi Ý tưởng Xanh Sinh viên 2027 | PENDING_VERIFICATION | không | Endpoint danh mục trả `404`, bài vẫn lên Search, duyệt trả `COMPETITION_NOT_VERIFIED` |
| `c1000000-0000-4000-8000-000000000006` | Winter Code Jam 2027 | REJECTED | không | Bài `CLOSED` với `COMPETITION_REJECTED` |
| `c1000000-0000-4000-8000-000000000007` | ICPC Vietnam 2027 | MERGED → ICPC | không | Trùng URL chuẩn hóa với ICPC mà không vi phạm unique |

Thời hạn, quy mô đội và mô tả của các cuộc thi thật là giá trị demo. Đối chiếu nguồn chính thức trước khi demo công khai. Cuộc thi đề xuất dùng domain `example.org`.

### Đội và bài tuyển

| Đội · ID | Cuộc thi | Thành viên / mục tiêu | Bài | Trạng thái lưu | Hạn mức đăng thêm |
| --- | --- | --- | --- | --- | --- |
| Nova `d1…001` | Imagine Cup | 3/4 (Bình trưởng đội, Chi, Dũng) | `b1…001` Backend developer, 2/2 suất | FILLED | **0** (ví dụ Nova của đặc tả) |
| | | | `b1…002` Mobile developer, 0/1 suất | OPEN | |
| Orbit `d1…002` | Imagine Cup | 1/3 (Hà) | `b1…003` UI/UX designer, 0/2 suất | OPEN | 0 |
| Lá Xanh `d1…003` | Ý tưởng Xanh (chờ xác minh) | 1/3 (Khánh) | `b1…004` Thiết kế đồ họa, 0/2 suất | OPEN | 0 |
| Sao Mai `d1…004` | Winter Code Jam (từ chối) | 1/3 (Minh) | `b1…005` Lập trình viên web | CLOSED · `COMPETITION_REJECTED` | 2 |
| Bitwise `d1…005` | ICPC | 1/3 (Ngọc; Đạt đã rời) | `b1…006` Giải thuật, 1/1 suất | FILLED | 0 |
| | | | `b1…007` Lập trình thi đấu C++, 0/2 suất | OPEN | |
| Gieo `d1…006` | Hult Prize | 1/4 (Phương) | `b1…008` Phân tích tài chính, 0/2 suất | OPEN | 1 |
| Đom Đóm `d1…007` | Space Apps | 1/4 (Sơn) | `b1…009` Phân tích dữ liệu vệ tinh, `closesAt` 2026-12-01 | OPEN, **hiệu lực EXPIRED** | 3 |

`…` viết tắt cho `000000-0000-4000-8000-000000000`. Ví dụ `b1…002` = `b1000000-0000-4000-8000-000000000002`.

### Hồ sơ và đơn

| Người · ID | Vai trò trong kịch bản |
| --- | --- |
| Nguyễn Minh An `a1…001` | Ứng viên chính. Đơn `e1…004` vào Nova (PENDING, chia sẻ CV `cf…001`), `e1…006` vào Orbit (PENDING), `e1…010` vào Gieo (WITHDRAWN, được nộp lại nếu bài còn mở và chưa có đội). Có một CV hiện hành và một CV đã thay. Khi duyệt An vào Nova, Nova đủ 4/4, bài `b1…002` sang FILLED, đơn của Giang đóng với `POST_FILLED`, đơn Orbit của An đóng với `ALREADY_IN_TEAM`. |
| Lê Thanh Bình `a1…002` | Trưởng đội Nova. |
| Phạm Bảo Chi `a1…003`, Hoàng Đức Dũng `a1…004` | Thành viên Nova từ đơn `e1…001`, `e1…002` (ACCEPTED). |
| Vũ Thu Giang `a1…005` | Đơn `e1…005` vào Nova (PENDING), `e1…008` vào Sao Mai (CLOSED · `COMPETITION_REJECTED`). |
| Đặng Ngọc Hà `a1…006` | Trưởng đội Orbit. |
| Bùi Gia Khánh `a1…007` | Trưởng đội Lá Xanh (cuộc thi chờ xác minh). |
| Đỗ Mai Linh `a1…008` | Đơn `e1…007` vào Lá Xanh (PENDING). Duyệt đơn này trả `COMPETITION_NOT_VERIFIED`. |
| Ngô Quang Minh `a1…009` | Trưởng đội Sao Mai. |
| Trịnh Bảo Ngọc `a1…010` | Trưởng đội Bitwise. |
| Lý Hoài Phương `a1…011` | Trưởng đội Gieo. |
| Châu Văn Sơn `a1…012` | Trưởng đội Đom Đóm. |
| Mạc Tiến Đạt `a1…013` | Bị từ chối ở Nova (`e1…003`). Đã vào Bitwise (`e1…009` ACCEPTED, membership `d2…008`) rồi rời đội. Đơn `e1…011` vào Đom Đóm vẫn PENDING trên bài đã hết hạn, nên khi xử lý sẽ đóng với `POST_EXPIRED`. |

`userId` demo không trùng `sub` của tài khoản Supabase thật. Khi có bộ tài khoản dev/test của Bảo Anh, ghép bằng cách thêm hồ sơ có `userId = sub`, hoặc dùng cơ chế giả lập người gọi trong test.

`objectKey` của CV demo chưa có tệp trên R2, nên link tải lỗi cho tới khi upload tệp mẫu.

### Chat và thông báo

Mỗi đội có một chat đội: `ca…001` Nova, `ca…002` Orbit, `ca…003` Lá Xanh, `ca…004` Sao Mai, `ca…005` Bitwise, `ca…006` Gieo, `ca…007` Đom Đóm.

| Yêu cầu · ID | Trạng thái API | Dùng để kiểm tra |
| --- | --- | --- |
| Hà → An `cb…001`, ngữ cảnh bài Orbit `b1…003` | `PENDING` | An chấp nhận, bỏ qua hoặc chặn. An gửi ngược lại Hà trả `CHAT_REQUEST_PENDING`. |
| Linh → Bình `cb…002` | `ACCEPTED`, chat 1–1 `ca…011` | Lời mở đầu `cc…006` có đúng một bản. Gửi yêu cầu mới giữa hai người trả `DIRECT_CONVERSATION_EXISTS`. |
| Sơn → Giang `cb…003` | `CLOSED` (IGNORE) | Sơn được gửi lại vì đã qua 24 giờ từ `decidedAt`. |
| Minh → Phương `cb…004` | `CLOSED` (BLOCK) | Yêu cầu mới theo cả hai chiều trả `CHAT_UNAVAILABLE`. |

| Hội thoại | Tin nhắn | Dùng để kiểm tra |
| --- | --- | --- |
| Nova `ca…001` | Bình `cc…001`, Chi `cc…002`, Dũng `cc…003` | Bình, Chi, Dũng đọc và gửi được. An chỉ có quyền sau khi được duyệt vào Nova. |
| Bitwise `ca…005` | Đạt `cc…004` (trước khi rời), Ngọc `cc…005` | Tin của Đạt vẫn còn. Đạt mở lại hội thoại nhận `404`. |
| Linh–Bình `ca…011` | Lời mở đầu `cc…006`, Bình trả lời `cc…007` | Chỉ Linh và Bình đọc được. |

15 thông báo `ce…001`–`ce…015` phủ đủ nhóm nguồn: đơn (nộp, duyệt, từ chối, rút, đóng do hệ thống), cuộc thi bị từ chối (trỏ tới bài `b1…005` của Sao Mai), yêu cầu chat nhận và được chấp nhận, tin nhắn mới. Chưa đọc: Bình 1 (đơn của An), Linh 1 (tin `cc…007`), An 1 (yêu cầu của Hà), Giang 1, Phương 1, Minh 1, Dũng 1.

## Kiểm chứng

`test/database-schema.test.ts` chạy khi có `DATABASE_URL`. Test tự seed (idempotent), kiểm tra danh mục chỉ gồm `VERIFIED`, đọc bài theo cuộc thi qua đội, hạn mức Nova 3/4, lịch sử của thành viên đã rời, tìm kiếm bỏ dấu và từng ràng buộc trong bảng trên. `test/database-chat.test.ts` kiểm tra chat đội của mỗi đội, chat 1–1 từ yêu cầu đã chấp nhận, lời mở đầu một lần, tin của người đã rời đội, thông báo chưa đọc và từng ràng buộc chat, thông báo, idempotency. Các ca vi phạm chạy trong giao dịch và luôn rollback. Các giao dịch ghi lên dữ liệu demo trong hai bộ test dùng cùng khóa advisory với seed. Bộ test xác thực dùng hồ sơ và CV riêng để chạy song song.

### Kiểm tra giao dịch đồng thời

Chạy bằng `npm run test:concurrency` khi cần thử, ví dụ trước khi viết hoặc sau khi sửa giao dịch duyệt đơn, gửi yêu cầu chat hoặc gửi tin, hoặc sau khi đổi ràng buộc về suất, membership, chat và idempotency. CI chạy `npm test` rồi chạy riêng `npm run test:concurrency` trên cùng database test. `test/database-concurrency.test.ts` dựng hai kết nối A và B chạy chồng nhau, rồi dùng `pg_stat_activity` chờ tới khi B thực sự đợi khóa của A. Nhờ vậy thứ tự xác định, không phụ thuộc thời gian chờ. Dữ liệu tạm (ID `99999999-…`) bị xóa sau mỗi ca.

| Ca | Kết quả mong đợi |
| --- | --- |
| Hai trưởng đội duyệt hai đơn vào suất cuối của cùng bài, có `FOR UPDATE` | Một đơn `ACCEPTED`. Lượt sau đọc lại bài đã `FILLED` và trả `POST_FILLED`. Bài 1/1, đúng một membership mới. |
| Cùng tình huống nhưng chỉ dùng `UPDATE slots_filled = slots_filled + 1`, không khóa | Lượt sau vẫn không vượt suất, nhưng lỗi là CHECK `23514`, API không có quyết định rõ ràng. Vì vậy vẫn cần khóa trước. |
| An được Nova và Orbit (cùng Imagine Cup) duyệt cùng lúc | Membership thứ hai chờ partial unique index rồi lỗi `23505`. API đóng đơn còn lại với `ALREADY_IN_TEAM`. |
| Khánh và Sơn gửi yêu cầu chat cho nhau cùng lúc | Yêu cầu thứ hai chờ unique theo cặp rồi lỗi `23505`. Chỉ còn một yêu cầu đang chờ (`CHAT_REQUEST_PENDING`). |
| Gửi lại tin nhắn cùng `Idempotency-Key` khi request đầu chưa commit | Lần sau chờ khóa chính rồi lỗi `23505`; API trả tin đã tạo, không tạo tin thứ hai. |

Hàm `approve()` trong test là mẫu thứ tự câu lệnh cho giao dịch duyệt đơn. Khi viết service, Hoàng có thể dùng cùng cách dựng hai kết nối để kiểm tra API qua Prisma `$transaction`: dùng `SELECT … FOR UPDATE` qua `$queryRaw`, vì Prisma Client không có API khóa dòng. Đã thử bỏ `FOR UPDATE`: ca đầu fail với `23514` thay vì `POST_FILLED`.

Không chạy tệp này cùng lúc với `npm test` hay `vitest` ở chế độ watch trên cùng database. Tệp phải commit dữ liệu tạm để hai kết nối thấy nhau, nên chạy song song sẽ làm sai các test đếm thành viên và suất của Nova trong `database-schema.test.ts`. Đã thử chạy song song: 4/8 lần fail.
