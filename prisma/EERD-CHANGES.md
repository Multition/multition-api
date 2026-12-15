# Schema so với EERD

[EERD](https://github.com/Multition/multition-docs/blob/main/architecture/eerd-drawing-guide.md) là mô hình khái niệm. `prisma/schema.prisma` ánh xạ đủ 14 thực thể và 18 bảng sang PostgreSQL: migration `discovery_schema` cho hồ sơ, cuộc thi, đội, bài tuyển và đơn; migration `chat_notifications` cho chat, thông báo và `IdempotencyRecord`. Tài liệu này ghi các chỗ schema thêm hoặc hiểu khác EERD, lý do và người cần biết. EERD giữ nguyên ở mức khái niệm; tệp này ghi phần ánh xạ để đối chiếu code với EERD. Nếu không đồng ý điểm nào, nêu trong review PR #5.

## 1. Thuộc tính thêm so với EERD

| Thực thể | Thêm | Lý do | Người cần biết |
| --- | --- | --- | --- |
| `RecruitmentPost` | `slotsFilled` (thuộc tính dẫn xuất) | Bằng số đơn `ACCEPTED` của bài, vì đơn đã duyệt không đổi trạng thái nữa. OpenAPI trả `slotsFilled` và `slotsRemaining`. MVP-CONTRACT (mục Rời đội) định nghĩa đây là số lượt duyệt theo lịch sử của bài. Lưu thành cột để CHECK chặn vượt suất ngay trong DB: `0 ≤ slotsFilled ≤ slotsTotal`, `OPEN` thì còn suất, `FILLED` thì đủ suất. | **Hoàng**: giao dịch duyệt khóa dòng bài (`SELECT … FOR UPDATE`), tăng `slots_filled` và chuyển `FILLED` trong cùng câu `UPDATE`. Không giảm khi thành viên rời. |
| `Competition` | `normalizedOfficialUrl` | Ghi chú 6 của EERD yêu cầu URL chuẩn hóa là duy nhất trong `PENDING_VERIFICATION` và `VERIFIED`. Cần một cột để đặt partial unique index. | **Hoàng**: tính bằng `normalizeOfficialUrl()` (`src/lib/competition-url.ts`) mỗi lần tạo hoặc sửa URL. Lỗi `23505` ứng với `COMPETITION_ALREADY_EXISTS`. |
| `Competition` | `updatedAt` | Admin sửa bản ghi bằng `VERIFY`/`UPDATE`. Cột này ghi lần sửa cuối, Prisma tự cập nhật. | Không cần làm gì. |
| `UserProfile` | `createdAt` | Ghi thời điểm hoàn tất onboarding. EERD chỉ có `updatedAt`. | Không cần làm gì. |
| `Message` | `openingRequestId` (duy nhất, có thể trống) | EERD yêu cầu `ACCEPT` đưa lời mở đầu vào lịch sử **đúng một lần**. Cột này đánh dấu bản sao lời mở đầu; unique làm lần chấp nhận lặp lỗi `23505` thay vì tạo bản thứ hai. | **Quốc**: ghi khi chấp nhận yêu cầu. |
| `TeamConversation`, `DirectConversation` | `kind` cố định (`TEAM`/`DIRECT`) | Để FK ghép `(conversationId, kind)` → `Conversation(conversationId, kind)` giữ chuyên biệt hóa **rời nhau**: hội thoại `TEAM` không thể nằm trong bảng chat 1–1. | Không cần ghi `kind` ở subtype, cột có mặc định. |
| `ProfileSkill`, `RecruitmentPostSkill`, `ProfileEvidence` | `position` | OpenAPI trả `skills`, `requiredSkills` và `evidence` dạng mảng. Cột này giữ thứ tự người dùng nhập. | **Hoàng**: ghi `position` bằng chỉ số trong mảng; đọc theo `ORDER BY position`. |

## 2. Khóa ngoại EERD đã gợi ý, ghi lại cho rõ

| Ánh xạ | Theo EERD | Hệ quả |
| --- | --- | --- |
| `TeamMembership.competitionId`, FK ghép `(teamId, competitionId)` → `Team(teamId, competitionId)` với `ON UPDATE CASCADE` | Ghi chú 2 và 7 | Partial unique `(userId, competitionId) WHERE endedAt IS NULL` chặn một người vào hai đội của cùng cuộc thi. Khi gộp cuộc thi, chỉ cần cập nhật `team.competition_id`; membership tự đổi theo. |
| `Application(cvId, applicantId)` → `CvDocument(cvId, userId)` | Ghi chú 5 | DB chặn việc đính kèm CV của người khác (`23503`). |
| `TeamMembership.applicationId` duy nhất, có thể trống | Quan hệ 1–1 `XÁC_NHẬN_THÀNH_VIÊN`, ghi chú 3 | `MEMBER` phải có đơn, `CAPTAIN` không có đơn (CHECK). Mỗi đội có một `CAPTAIN` đang hiệu lực (partial unique). |
| `Competition.mergedIntoCompetitionId` | Ghi chú 7 | Có giá trị khi và chỉ khi `MERGED`. `reviewReason` có giá trị khi và chỉ khi `REJECTED` (CHECK). |
| `ProfileSkill`, `ProfileInterest`, `RecruitmentPostSkill` | Ellipse đôi | Mỗi thuộc tính đa trị là một bảng có khóa ghép. |
| `Conversation` → `TeamConversation`, `DirectConversation`, mỗi subtype dùng `conversationId` làm PK và FK | IS-A toàn phần, rời nhau; mục "Đối chiếu với 18 bảng" | Rời nhau được DB bảo đảm (xem mục 1). **Toàn phần** (hội thoại nào cũng có subtype) do giao dịch tạo đội và giao dịch chấp nhận yêu cầu bảo đảm, vì ghi supertype trước subtype. |
| `TeamConversation.teamId` duy nhất | Quan hệ 1–1 `CÓ_CHAT_ĐỘI` | Mỗi đội tối đa một chat đội. Có đúng một chat đội nhờ giao dịch tạo đội. |
| `DirectConversation.requestId` duy nhất | Quan hệ 1–1 `MỞ_CHAT_TRỰC_TIẾP` | Mỗi yêu cầu mở tối đa một chat 1–1. Service chỉ tạo khi `decision = ACCEPT`. |
| `ChatRequest.decision` có thể trống, unique theo cặp `(LEAST(senderId, recipientId), GREATEST(…))` khi `decision` khác `IGNORE` | Bước 3: một yêu cầu chờ hoặc một chat đã chấp nhận cho mỗi cặp; `BLOCK` chặn hai chiều | `23505` khi gửi trùng chiều, ngược chiều, sau khi đã có chat hoặc sau khi bị chặn. Sau `IGNORE`, service kiểm tra 24 giờ từ `decidedAt`. |
| `Notification`: 4 FK nguồn có thể trống (`applicationId`, `chatRequestId`, `messageId`, `recruitmentPostId`) và `actorId` có thể trống | Bước 4: mỗi thông báo chọn đúng một nguồn theo `type`; tác nhân trống cho hệ thống | CHECK đúng một nguồn và nguồn khớp `type`. Unique `NULLS NOT DISTINCT` theo người nhận + loại + nguồn để chống trùng. |
| `IdempotencyRecord` khóa ghép `(userId, method, requestPath, key)`, không FK tới hồ sơ | Bảng kỹ thuật thứ 18 | `userId` là `sub` của người gọi; bảng không phụ thuộc việc người đó đã có hồ sơ. |

## 3. Quy ước đặt tên và kiểu

- Bảng và cột trong DB dùng `snake_case` (`recruitment_post.slots_total`). Khóa chính đặt theo thực thể (`competition_id`). Prisma Client vẫn dùng `camelCase` như EERD.
- ID là UUID sinh bằng `gen_random_uuid()`. Thời gian dùng `timestamptz(3)`. Số người, số suất và số giờ dùng `smallint`. Độ dài `varchar` lấy theo `maxLength` của OpenAPI.
- Các giá trị liệt kê của EERD là enum PostgreSQL với cùng giá trị.
- Ràng buộc mà Prisma không biểu diễn được (CHECK, partial unique, index theo biểu thức, hàm `multition_search_fold`) nằm ở cuối mỗi migration. Unique `notification_one_per_event` được khai báo trong schema với cùng tên để Prisma không đòi xóa, còn migration tạo nó với `NULLS NOT DISTINCT`. Sau khi migrate, chạy `npm run db:drift`.

## 4. Hành vi cần thống nhất

**Bài hết hạn.** EERD ghi: khi bài mở hết hạn, đơn đang chờ chuyển `CLOSED` với `POST_EXPIRED` và `resolvedAt = closesAt`. Schema hiện **không tự đổi trạng thái theo thời gian**. Bài lưu `OPEN` mà `closesAt ≤ now()` được tính là `EXPIRED` khi đọc, và không giữ suất khi tính `availableToPublish`. MVP-CONTRACT (mục Hiệu lực của hạn tuyển) ghi rằng mọi thao tác đọc và ghi dùng trạng thái hiệu lực, và "thông báo hết hạn được ghi một lần cho mỗi đơn **khi trạng thái được xử lý**". Như vậy cách lưu hiện tại khớp contract. Còn cần chốt thời điểm xử lý: API đóng bài và đơn khi chạm tới chúng, hay một tác vụ định kỳ (**Hoàng**, **Quốc**). Unique chống trùng thông báo bảo đảm `APPLICATION_CLOSED` chỉ ghi một lần dù xử lý lặp. Seed có ca Đom Đóm (`b1…009`, đơn `e1…011`) để kiểm tra.

## 5. Chỗ OpenAPI và DB chưa khớp

Các chỗ dưới đây có giá trị OpenAPI chấp nhận nhưng DB từ chối. PostgreSQL trả `22003` khi số vượt kiểu, `22001` khi chuỗi quá dài; nếu không xử lý, API sẽ trả `500`.

| Trường | OpenAPI | DB | Đề xuất |
| --- | --- | --- | --- |
| `targetTeamSize`, `slotsTotal`, `minTeamSize`, `maxTeamSize` | Không có `maximum` | `smallint`, tối đa 32767 | **Bảo Anh** thêm `maximum` vào contract, hoặc **Hoàng** kiểm tra trong DTO. |
| `ProfileEvidence.url` | Không có `maxLength` | `varchar(2048)` | Thêm `maxLength: 2048` như `officialUrl`. |
| `CvMetadata.fileName` | Không có `maxLength` | `varchar(255)` | Hoàng kiểm tra hoặc cắt tên tệp khi upload, hoặc thêm `maxLength: 255`. |
| `avatarUrl` | Không có `maxLength` | `varchar(2048)` | Lấy từ nhà cung cấp đăng nhập, hiếm khi vượt. Chỉ ghi nhận. |
| `normalizedOfficialUrl` | `officialUrl` tối đa 2048 | `varchar(2048)` | Chuẩn hóa có thể làm URL dài hơn, ví dụ khi mã hóa ký tự. Hoàng kiểm tra độ dài sau chuẩn hóa và trả `422`. |

Các trường còn lại khớp với OpenAPI: độ dài chuỗi, khoảng giờ 0–168, kích thước CV, quy mô đội tối thiểu, enum và trường có thể trống. Phần chat cũng khớp: `MessageText` tối đa 2000 ký tự và không rỗng sau khi bỏ khoảng trắng, enum `NotificationType`, `ConversationKind` và quyết định `ACCEPT`/`IGNORE`/`BLOCK`.
