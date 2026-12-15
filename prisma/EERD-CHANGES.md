# Schema so với EERD

[EERD](https://github.com/Multition/multition-docs/blob/main/architecture/eerd-drawing-guide.md) là mô hình khái niệm. `prisma/schema.prisma` và migration `discovery_schema` ánh xạ phần hồ sơ, cuộc thi, đội, bài tuyển và đơn sang PostgreSQL. Tài liệu này ghi các chỗ schema thêm hoặc hiểu khác EERD, lý do và người cần biết. EERD giữ nguyên ở mức khái niệm; tệp này ghi phần ánh xạ để đối chiếu code với EERD. Nếu không đồng ý điểm nào, nêu trong review PR #5.

## 1. Thuộc tính thêm so với EERD

| Thực thể | Thêm | Lý do | Người cần biết |
| --- | --- | --- | --- |
| `RecruitmentPost` | `slotsFilled` (thuộc tính dẫn xuất) | Bằng số đơn `ACCEPTED` của bài, vì đơn đã duyệt không đổi trạng thái nữa. OpenAPI trả `slotsFilled` và `slotsRemaining`. MVP-CONTRACT (mục Rời đội) định nghĩa đây là số lượt duyệt theo lịch sử của bài. Lưu thành cột để CHECK chặn vượt suất ngay trong DB: `0 ≤ slotsFilled ≤ slotsTotal`, `OPEN` thì còn suất, `FILLED` thì đủ suất. | **Hoàng**: giao dịch duyệt khóa dòng bài (`SELECT … FOR UPDATE`), tăng `slots_filled` và chuyển `FILLED` trong cùng câu `UPDATE`. Không giảm khi thành viên rời. |
| `Competition` | `normalizedOfficialUrl` | Ghi chú 6 của EERD yêu cầu URL chuẩn hóa là duy nhất trong `PENDING_VERIFICATION` và `VERIFIED`. Cần một cột để đặt partial unique index. | **Hoàng**: tính bằng `normalizeOfficialUrl()` (`src/lib/competition-url.ts`) mỗi lần tạo hoặc sửa URL. Lỗi `23505` ứng với `COMPETITION_ALREADY_EXISTS`. |
| `Competition` | `updatedAt` | Admin sửa bản ghi bằng `VERIFY`/`UPDATE`. Cột này ghi lần sửa cuối, Prisma tự cập nhật. | Không cần làm gì. |
| `UserProfile` | `createdAt` | Ghi thời điểm hoàn tất onboarding. EERD chỉ có `updatedAt`. | Không cần làm gì. |
| `ProfileSkill`, `RecruitmentPostSkill`, `ProfileEvidence` | `position` | OpenAPI trả `skills`, `requiredSkills` và `evidence` dạng mảng. Cột này giữ thứ tự người dùng nhập. | **Hoàng**: ghi `position` bằng chỉ số trong mảng; đọc theo `ORDER BY position`. |

## 2. Khóa ngoại EERD đã gợi ý, ghi lại cho rõ

| Ánh xạ | Theo EERD | Hệ quả |
| --- | --- | --- |
| `TeamMembership.competitionId`, FK ghép `(teamId, competitionId)` → `Team(teamId, competitionId)` với `ON UPDATE CASCADE` | Ghi chú 2 và 7 | Partial unique `(userId, competitionId) WHERE endedAt IS NULL` chặn một người vào hai đội của cùng cuộc thi. Khi gộp cuộc thi, chỉ cần cập nhật `team.competition_id`; membership tự đổi theo. |
| `Application(cvId, applicantId)` → `CvDocument(cvId, userId)` | Ghi chú 5 | DB chặn việc đính kèm CV của người khác (`23503`). |
| `TeamMembership.applicationId` duy nhất, có thể trống | Quan hệ 1–1 `XÁC_NHẬN_THÀNH_VIÊN`, ghi chú 3 | `MEMBER` phải có đơn, `CAPTAIN` không có đơn (CHECK). Mỗi đội có một `CAPTAIN` đang hiệu lực (partial unique). |
| `Competition.mergedIntoCompetitionId` | Ghi chú 7 | Có giá trị khi và chỉ khi `MERGED`. `reviewReason` có giá trị khi và chỉ khi `REJECTED` (CHECK). |
| `ProfileSkill`, `ProfileInterest`, `RecruitmentPostSkill` | Ellipse đôi | Mỗi thuộc tính đa trị là một bảng có khóa ghép. |

## 3. Quy ước đặt tên và kiểu

- Bảng và cột trong DB dùng `snake_case` (`recruitment_post.slots_total`). Khóa chính đặt theo thực thể (`competition_id`). Prisma Client vẫn dùng `camelCase` như EERD.
- ID là UUID sinh bằng `gen_random_uuid()`. Thời gian dùng `timestamptz(3)`. Số người, số suất và số giờ dùng `smallint`. Độ dài `varchar` lấy theo `maxLength` của OpenAPI.
- Các giá trị liệt kê của EERD là enum PostgreSQL với cùng giá trị.
- Ràng buộc mà Prisma không biểu diễn được (CHECK, partial unique, hàm `multition_search_fold`) nằm ở cuối migration. Sau khi migrate, chạy `npm run db:drift`.

## 4. Hành vi cần thống nhất

**Bài hết hạn.** EERD ghi: khi bài mở hết hạn, đơn đang chờ chuyển `CLOSED` với `POST_EXPIRED` và `resolvedAt = closesAt`. Schema hiện **không tự đổi trạng thái theo thời gian**. Bài lưu `OPEN` mà `closesAt ≤ now()` được tính là `EXPIRED` khi đọc, và không giữ suất khi tính `availableToPublish`. Cần chốt ai đóng bài và đơn: API làm khi đọc hoặc ghi, hay một tác vụ định kỳ (**Hoàng**, **Quốc**). Seed có ca Đom Đóm (`b1…009`, đơn `e1…011`) để kiểm tra.

## 5. Chỗ OpenAPI và DB chưa khớp

Các chỗ dưới đây có giá trị OpenAPI chấp nhận nhưng DB từ chối. PostgreSQL trả `22003` khi số vượt kiểu, `22001` khi chuỗi quá dài; nếu không xử lý, API sẽ trả `500`.

| Trường | OpenAPI | DB | Đề xuất |
| --- | --- | --- | --- |
| `targetTeamSize`, `slotsTotal`, `minTeamSize`, `maxTeamSize` | Không có `maximum` | `smallint`, tối đa 32767 | **Bảo Anh** thêm `maximum` vào contract, hoặc **Hoàng** kiểm tra trong DTO. |
| `ProfileEvidence.url` | Không có `maxLength` | `varchar(2048)` | Thêm `maxLength: 2048` như `officialUrl`. |
| `CvMetadata.fileName` | Không có `maxLength` | `varchar(255)` | Hoàng kiểm tra hoặc cắt tên tệp khi upload, hoặc thêm `maxLength: 255`. |
| `avatarUrl` | Không có `maxLength` | `varchar(2048)` | Lấy từ nhà cung cấp đăng nhập, hiếm khi vượt. Chỉ ghi nhận. |
| `normalizedOfficialUrl` | `officialUrl` tối đa 2048 | `varchar(2048)` | Chuẩn hóa có thể làm URL dài hơn, ví dụ khi mã hóa ký tự. Hoàng kiểm tra độ dài sau chuẩn hóa và trả `422`. |

Các trường còn lại khớp với OpenAPI: độ dài chuỗi, khoảng giờ 0–168, kích thước CV, quy mô đội tối thiểu, enum và trường có thể trống.
