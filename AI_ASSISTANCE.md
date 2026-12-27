# Khai báo hỗ trợ AI

## Tuyên bố Assignment 3

Số hạng mục theo bản khai báo v1 của nhóm Cyberware. Nhật ký bên dưới ghi phạm vi mã nguồn và kiểm chứng của repo. [Khai báo toàn nhóm](https://github.com/Multition/multition-docs/blob/main/AI_ASSISTANCE.md)

| Hạng mục | Công cụ và mức | Đóng góp của AI | Người phụ trách và phần xác minh |
| --- | --- | --- | --- |
| 1. Kiến trúc và nghiệp vụ | Codex — L1 | Gợi ý kiến trúc và điều chỉnh một số luồng. | Cả nhóm thảo luận, chốt stack, kiến trúc, tính năng, luồng MVP và hướng mở rộng. |
| 2. Hợp đồng API | Codex — L2 | Dựng khung backend, soạn một phần hợp đồng và hỗ trợ đồng bộ snapshot. | Bảo Anh điều phối tích hợp. Nhóm đối chiếu nghiệp vụ, phản hồi API và kiểu dữ liệu mobile. |
| 3. Cơ sở dữ liệu và seed | Claude Code (Opus) — L2 | Soạn bản nháp schema, ràng buộc, seed và kiểm thử. | Quốc xác định phạm vi, thiết lập môi trường, rà ràng buộc và tổ chức seed. Kiểm tra khởi tạo, nạp lại và giao dịch đồng thời. |
| 4. Đăng nhập và phiên | Codex — L1 | Hỗ trợ xác thực, phân quyền, Google OAuth và lưu phiên. | Bảo Anh cấu hình và tích hợp. Nhóm thử đăng nhập, đăng xuất, làm mới và giữ phiên khi nâng cấp APK. |
| 5. Khám phá và tìm kiếm | OpenCode (OpenAI), Codex — L2 | Soạn một phần API và kiểm thử, hỗ trợ đối chiếu UI với thiết kế. | Hoàng chọn giải pháp, hoàn thiện API và kiểm tra ca thiếu hồ sơ. Trung làm UI. Bảo Anh tích hợp. Nhóm kiểm tra dữ liệu trên APK. |
| 6. Đăng tuyển, xét đơn và đội | OpenCode (OpenAI), Codex — L2 | Hỗ trợ xử lý bài, đơn, thành viên, biểu mẫu và các ca kiểm thử quyền, gửi lại, tranh suất cuối. | Hoàng chốt quy tắc, cung cấp mã mẫu, thử đăng bằng phiên thật và rà cấu trúc xét đơn. Trung làm luồng mobile. Bảo Anh tích hợp. Nhóm thử giao dịch và UI với dữ liệu mẫu. |
| 7. Quản trị cuộc thi | OpenCode (OpenAI), Codex — L2 | Soạn một phần API duyệt và gộp, hỗ trợ phân quyền và kiểm thử mobile. | Hoàng xác định quy tắc. Trung làm màn quản trị. Bảo Anh tích hợp. Nhóm thử xác minh, sửa, từ chối và gộp trên dữ liệu thử. |
| 8. Chat và thông báo | Claude Code (Opus), Codex — L2 | Soạn backend và kiểm thử, hỗ trợ tích hợp, đồng bộ và gửi lại tin nhắn. | Quốc rà thiết kế, chạy lại test và thử API thông báo. Trung làm luồng mobile. Bảo Anh tích hợp. Nhóm thử gửi lại, mở thông báo và thu hồi quyền chat. |
| 9. Hồ sơ và CV riêng tư | OpenCode (OpenAI), Codex — L2 | Hỗ trợ API lưu và chia sẻ CV, UI, sửa lỗi PDF và hướng dẫn xác minh kho. | Hoàng thiết kế cách lưu tệp, xử lý lỗi và thu hồi quyền. Trung làm UI. Bảo Anh tích hợp, cấu hình kho. Nhóm ghi nhận thử quyền và tải lên, tải xuống, xóa PDF tổng hợp trên môi trường thật. |
| 10. Hạ tầng, phát hành và giám sát | Codex — L1 | Hỗ trợ workflow triển khai, mã yêu cầu và hướng dẫn vận hành API. | Bảo Anh rà cấu hình và phụ trách phát hành. Nhóm xác minh API chạy trên EC2, có log request và mã HTTP. [Minh chứng vận hành](https://github.com/Multition/multition-docs/blob/main/development/assignment-3-pilot.md#minh-chứng-vận-hành-sau-phát-hành) |

Các mô tả đánh dấu chưa kiểm thử trong nhật ký dưới đây phản ánh phạm vi của từng đợt phát triển. Bảng trên ghi các lượt xác minh nhóm báo cáo ở mốc bàn giao Assignment 3.

## Nhật ký hỗ trợ theo đợt

Sau phản hồi khi thử APK 0.1.2, Codex hỗ trợ cập nhật hợp đồng, migration và ca hồi quy cho thông báo bị loại, nộp đơn lại, số hội thoại chưa đọc và xóa thông báo. Các ca HTTP dùng dữ liệu kiểm thử trên PostgreSQL local. Bảo Anh phụ trách review quy tắc tuyển và kiểm chứng bản phát hành tiếp theo.

Codex đã đề xuất kiến trúc NestJS và tạo bản đầu của scaffold, cấu hình Prisma, OpenAPI và kiểm thử nền. Phạm vi hiện tại gồm `src/`, `prisma/`, `scripts/export-openapi.ts`, `test/app.test.ts` và `.github/workflows/ci.yml`. Codex từng hỗ trợ soạn cấu hình cloud của phương án trước, hiện đã được thay bằng kế hoạch EC2.

Trong đợt bàn giao Assignment 3, Codex soạn phần cập nhật Home, Search và xác minh cuộc thi trong `openapi/mvp-v1.yaml`, `openapi/MVP-CONTRACT.md` và lệnh sinh/đồng bộ types. Nghiệp vụ dựa trên quyết định của nhóm và prototype Figma. Bảo Anh phụ trách duyệt contract và xác nhận bằng kiểm tra OpenAPI, TypeScript và response thực tế theo từng luồng.

Codex hỗ trợ viết `src/auth/` để xác minh JWT bằng JWKS, ánh xạ quyền quản trị theo cấu hình và trả lỗi theo hợp đồng MVP. `test/auth.test.ts` kiểm tra guard qua HTTP bằng khóa test. Bảo Anh phụ trách review, cấu hình project Supabase và xác nhận lại với phiên Google thật khi tích hợp module hồ sơ.

Codex tạo bản đầu workflow kiểm chứng Docker image và triển khai AWS qua SSM (`.github/workflows/ci.yml`, `scripts/*-api.sh`, `scripts/smoke-images.sh`, `scripts/deploy-ec2.sh`, `scripts/release-aws.sh`). Codex bổ sung revision header và request ID để đối chiếu khi kiểm thử. Bảo Anh phụ trách review quy trình, chọn môi trường phát hành và ghi kết quả kiểm chứng trên AWS cùng link workflow sau khi chạy.

Nhóm chốt NestJS theo kiến trúc modular monolith. Hạng mục 1 ghi quyết định kiến trúc, hạng mục 2 ghi trách nhiệm soạn và tích hợp hợp đồng. Kết quả chạy tự động theo từng PR là minh chứng kỹ thuật.

Trong issue schema và dữ liệu demo cho luồng khám phá, Claude Code (Opus) đề xuất và soạn `prisma/schema.prisma`, migration `discovery_schema` gồm cả ràng buộc viết tay, `prisma/demo-data.ts`, `prisma/demo-seed.ts`, `prisma/seed.ts`, `src/lib/competition-url.ts`, các test `test/database-schema.test.ts` và `test/competition-url.test.ts`, cùng `prisma/SEED.md` và `prisma/EERD-CHANGES.md` (đối chiếu schema với EERD và OpenAPI). Bản nháp được kiểm chứng trên PostgreSQL 18.7 từ `multition-infra/compose.dev.yaml` với volume mới: migrate từ DB trống, `db:drift` và `prisma migrate dev` với shadow DB không sinh thay đổi, seed chạy hai lần cho cùng kết quả, typecheck, build và 32 test của schema/seed đạt (cả bộ `npm test` 42 test sau khi rebase lên commit xác thực Supabase).

Phần Trương Hữu Quốc tự thực hiện trong issue này:

- Xác định phạm vi issue từ bản bàn giao, EERD, OpenAPI và ca nghiệm thu, rồi yêu cầu đối chiếu khóa và ràng buộc với các nguồn đó.
- Dựng môi trường chạy thật: bật lại WSL và Virtual Machine Platform, chạy Docker, cài Node 24 qua nvm-windows, chạy PostgreSQL 18 từ `multition-infra`.
- Rà kết quả theo các mục bàn giao của issue #5 và #8, yêu cầu chạy lại toàn bộ kiểm tra trước khi commit.
- Quyết định:
  - Chưa gắn hồ sơ demo vào tài khoản Supabase thật
  - Đổi link minh chứng demo trỏ tới domain thật sang `example.org`.
  - Tách test giao dịch đồng thời khỏi `npm test` thay vì đổi cấu hình Vitest chung.
  - Chia công việc thành hai nhánh theo issue #5 và #8.
  - Giữ nguyên EERD và ghi phần ánh xạ trong `prisma/EERD-CHANGES.md`.

Mức đóng góp: AI soạn phần lớn code và tài liệu; Quốc định hướng phạm vi, ra quyết định thiết kế, dựng môi trường và kiểm chứng.

Trong issue migration và ràng buộc dữ liệu nghiệp vụ MVP, Claude Code (Opus) đề xuất và soạn 7 bảng còn lại của EERD trong `prisma/schema.prisma` và migration `chat_notifications` (yêu cầu chat, hội thoại cùng hai subtype, tin nhắn, thông báo, `idempotency_record`) gồm cả ràng buộc viết tay, dữ liệu demo chat và thông báo trong `prisma/demo-data.ts` và `prisma/demo-seed.ts`, `test/database-chat.test.ts`, `test/database-concurrency.test.ts` (chạy riêng bằng `npm run test:concurrency`), cùng phần cập nhật `prisma/SEED.md` và `prisma/EERD-CHANGES.md`. Kiểm chứng trên PostgreSQL 18.7: migrate từ DB trống, `db:drift` và `prisma migrate dev` với shadow DB không sinh thay đổi, seed chạy hai lần cho cùng kết quả, `npm test` 61 test đạt năm lần liên tiếp, `npm run test:concurrency` 5 test đạt. Đã thử bỏ `FOR UPDATE` (ca tranh suất cuối fail) và bỏ tạm unique theo cặp chat và unique chống trùng thông báo trong giao dịch rollback (lệnh vi phạm lọt qua), để xác nhận test dựa vào đúng ràng buộc. Trương Hữu Quốc kiểm tra và chạy thử thủ công và đối chiếu với eerd của nhóm hiện tại.

Codex soạn code nền dùng chung cho API MVP theo OpenAPI và các ràng buộc Prisma đã được nhóm thống nhất. Phần thay đổi gồm Problem Details, kiểm tra onboarding, `GET /v1/me`, phân trang cursor và cơ chế dùng lại kết quả theo `Idempotency-Key`. Ca kiểm thử dùng token ký cho môi trường test, dữ liệu seed và PostgreSQL tạm để quan sát lỗi HTTP, phân trang, rollback và request đồng thời. Kết quả review của nhóm và kiểm chứng bằng phiên Google thật được ghi khi tích hợp các màn hình.

Trong issue chat 1–1 qua yêu cầu trò chuyện, Claude Code (Opus) lập kế hoạch theo OpenAPI và hợp đồng MVP, rồi soạn module `src/messaging` (gửi, xem, liệt kê và quyết định yêu cầu chat; liệt kê, mở hội thoại; tải và gửi tin), hàm dùng chung `recordNotifications`, khai báo Swagger và các test HTTP `test/api-*.test.ts` chạy trên PostgreSQL với hồ sơ tạm. Các ca đã chạy gồm gửi lại cùng `Idempotency-Key`, hai người gửi yêu cầu cho nhau đồng thời, chấp nhận hai lần đồng thời, thời gian chờ sau IGNORE, chặn hai chiều, quyền đọc của thành viên đã rời đội và phân trang cursor. Trương Hữu Quốc rà soát thiết kế, chạy lại bộ kiểm tra và xác nhận hành vi trước khi mở PR.

Trần Nguyễn Kim Hoàng phụ trách phát triển API danh sách và chi tiết cuộc thi, phối hợp với OpenAI trong phạm vi đã thống nhất. Hoàng tham gia định hướng kiến trúc, lựa chọn giải pháp, viết code, review và hoàn thiện mã nguồn. AI hỗ trợ hiện thực một phần trong `src/competitions/`, soạn kiểm thử HTTP tại `test/competitions.test.ts` và cập nhật tài liệu, dựa trên contract, Prisma và nền HTTP/auth hiện có.

Hoàng đã kiểm thử thủ công thành công các trường hợp `403 PROFILE_REQUIRED` và `200 OK` của API danh sách cuộc thi qua Swagger. Kiểm chứng tự động đạt 32 test HTTP cuộc thi, 122/122 test của bộ kiểm thử chung và 5/5 test đồng thời; kiểm tra contract, TypeScript, build và migration/drift đều đạt. Test HTTP dùng PostgreSQL với migration và seed thật trong DB tạm, chỉ giả lập bộ xác minh token. Các kết quả này chưa xác nhận trọn luồng đăng nhập Google hoặc tích hợp mobile.

Với API đọc bài tuyển, Hoàng thống nhất phạm vi và cách tổ chức trong module Recruitment theo kiến trúc của nhóm, xây dựng khung chuẩn và scaffold cho việc hiện thực và hiện thực mẫu. OpenAI hỗ trợ soạn controller, service, query DTO và Swagger schema trong `src/recruitment/`, đăng ký module, viết `test/recruitment-posts.test.ts` và cập nhật tài liệu. Phần hiện thực gồm tìm kiếm, lọc theo cuộc thi, phân trang, trạng thái hiệu lực và thông tin ứng tuyển của người gọi; tái sử dụng nền HTTP/auth và Prisma hiện có.

64 test HTTP bài tuyển đạt trên PostgreSQL với migration và seed thật trong DB tạm, chỉ giả lập bộ xác minh token; các ca hết hạn kiểm soát đồng hồ để kiểm tra đúng mốc `closesAt`. Bộ kiểm thử chung đạt 186/186, kiểm thử đồng thời đạt 5/5; kiểm tra contract, TypeScript, build và migration/drift đều đạt. Chưa kiểm thử thủ công hai endpoint bài tuyển bằng phiên Supabase thật hoặc xác minh tích hợp mobile.

Trong lượt tích hợp PR chat, Codex hỗ trợ xử lý xung đột module, bổ sung schema phản hồi Swagger, đồng bộ cách tính hash retry với hợp đồng MVP và nạp dữ liệu demo cho test HTTP chat. Codex phát hiện phân trang hội thoại bị lặp với múi giờ Việt Nam, cấu hình phiên PostgreSQL của API sang UTC và bổ sung kiểm tra hồi quy. Bảo Anh phụ trách rà soát kết quả kiểm chứng.

OpenAI hỗ trợ soạn `RecruitmentPostManagementService` dựa trên hướng dẫn về logic nghiệp vụ và code mẫu của Hoàng, hướng dẫn cập nhật DTO, bổ sung controller và Swagger schema, tách phần ánh xạ response dùng chung và viết `test/recruitment-post-management.test.ts`. Phần hiện thực kiểm tra quyền trưởng đội, khóa vai trò/số suất khi đã có đơn, giữ hạn mức suất và xử lý bài/đơn/thông báo trong cùng giao dịch, tái sử dụng `recordNotifications` của nền chung. Chưa bao gồm API đăng bài hoặc nghiệp vụ duyệt đơn.

73 test HTTP quản lý bài đạt với PostgreSQL và DB tạm, gồm ca cạnh tranh giữa hai bài cùng đội, gửi lại yêu cầu đóng, hết hạn trong lúc chờ khóa và rollback khi ghi thông báo thất bại. Bộ kiểm thử kết hợp Recruitment và Messaging đạt 293/293; kiểm thử đồng thời hiện có đạt 5/5. DB kiểm chứng được migrate và nạp seed trước khi chạy test. Kiểm tra contract, TypeScript, build và migration/drift đạt. Chưa kiểm thử thủ công các endpoint ghi bằng phiên Supabase thật hoặc tích hợp mobile.

Với API đăng bài, Hoàng chốt phạm vi tạo đội hoặc dùng đội hiện có, yêu cầu hỗ trợ đầy đủ đề xuất cuộc thi và tiếp tục giữ kiến trúc. OpenAI hỗ trợ soạn `RecruitmentPostPublishingService`, `CompetitionProposalsService`, DTO và Swagger, dùng nền idempotency hiện có và tách logic hạn mức, hết hạn, đóng đơn dùng chung với sửa/đóng bài, dựa trên code mẫu và hướng dẫn nghiệp vụ mà Hoàng cung cấp. AI bổ sung `test/recruitment-post-publication.test.ts`, cập nhật tài liệu và sinh lại OpenAPI/types đầy đủ. Phần này không thay schema, không hiện thực API admin hoặc duyệt đơn; Hoàng tiếp tục review mã và kiểm chứng tích hợp trước khi bàn giao.

Kiểm chứng tự động trong Docker với Node 24 và PostgreSQL đạt 68 test HTTP đăng bài, tổng 361/361 test và 5/5 test đồng thời nền DB. Đã chạy `db:generate`, migration từ DB tạm trống, kiểm tra drift, seed, `contracts:check`, typecheck và build. Các ca gồm tạo đội/chat, đề xuất trùng URL, retry, tranh suất với đăng/sửa và rollback toàn bộ khi ghi bài thất bại. Prettier đạt; ESLint không có lỗi, còn cảnh báo complexity 17 ở giao dịch sửa bài. Hoàng đã kiểm thử thủ công đăng bài bằng phiên Supabase thật.

Trong review PR đăng tuyển, Codex dùng chung bộ đếm ký tự Unicode giữa chat và các DTO đăng, sửa bài. Các ca HTTP kiểm tra chuỗi sát giới hạn, kỹ năng chứa emoji và chuỗi không hợp lệ với PostgreSQL.

Codex hiện thực ba API đọc đội cho màn quản lý bài tuyển. Phần tích hợp dùng lại phân trang, mapper bài tuyển, quy tắc hết hạn và quyền thành viên hiện tại, đồng thời kiểm tra response với client mobile qua HTTP local.

Trong issue chat đội và thông báo (#3), Claude Code (Opus) đối chiếu issue, bản bàn giao, đặc tả kiến trúc, OpenAPI và MVP-CONTRACT để lập thiết kế và kế hoạch, rồi soạn module `src/notifications` (`GET /v1/notifications`, `PATCH /v1/notifications/{id}`, mapper nguồn → `target`), helper `recordCompetitionDecisionNotifications` cho giao dịch xác minh cuộc thi, helper đội tạm `test/helpers/team.ts` và các test `test/api-team-chat.test.ts`, `test/api-notifications.test.ts`, `test/notification-mapper.test.ts`, `test/record-competition-decision.test.ts`. Các ca đã chạy gồm thông báo tin nhắn cho đội hình hiện tại, từ chối người đã rời đội kể cả khi gửi lại cùng key, gửi tin trong lúc rời đội, phân trang thông báo cùng thời điểm, đánh dấu đã đọc lặp lại, đồng thời và khi đồng hồ API chậm hơn database. Thông báo nộp, rút, duyệt đơn và xác minh qua API thật chưa kiểm chứng vì phụ thuộc #11, #12.
Trương Hữu Quốc rà soát thiết kế và kế hoạch, đọc lại src/notifications và các test, tự chạy lại typecheck, bộ test và db:seed, thử GET/PATCH /v1/notifications trên Swagger với tài khoản demo.

Với API đọc đề xuất dành cho admin, Hoàng thống nhất phạm vi và cách chia bước triển khai theo contract hiện có, đưa ra chỉ dẫn nghiệp vụ và code mẫu. OpenAI hỗ trợ soạn controller, guard quyền admin, service đọc, query DTO và Swagger trong `src/competitions/`. Hoàng yêu cầu tách mapper cuộc thi dùng chung với API công khai, viết `test/competition-review.test.ts` và cập nhật tài liệu/OpenAPI sinh từ source.

Với thao tác xác minh, chỉnh sửa và từ chối cuộc thi, Hoàng duyệt phạm vi và tiếp tục phát triển theo contract đã thống nhất. OpenAI hỗ trợ soạn `CompetitionModerationService`, DTO và Swagger cho ba action `VERIFY`, `UPDATE`, `REJECT`, tái sử dụng xử lý hết hạn và ghi thông báo trong transaction, đồng thời điều chỉnh thứ tự khóa của đường đăng bài để tương thích với admin.

Với thao tác gộp cuộc thi, Hoàng duyệt phạm vi xử lý đội phù hợp và đội xung đột theo contract của nhóm. OpenAI hỗ trợ soạn `CompetitionMergeService`, bổ sung action `MERGE` vào DTO/controller/Swagger, dùng chung cách ghi thông báo cho trưởng đội và hoàn thiện đường đăng bài khi đội chuyển cuộc thi trong lúc chờ khóa. Phần hiện thực giữ ID đội, bài, đơn, membership và hội thoại, sử dụng FK hiện có để cập nhật liên kết cuộc thi, không thay schema hoặc quy tắc contract MVP. Hoàng phụ trách review mã, hoàn thiện nghiệp vụ và quyết định bàn giao.

Codex hỗ trợ tích hợp PR #23 và #24, dùng chung helper thông báo quyết định cuộc thi, kiểm tra thông báo từ API xét duyệt qua hộp thư của trưởng đội và sinh lại OpenAPI/types.

OpenAI hỗ trợ soạn module `src/applications/`, đăng ký module, cập nhật tài liệu sử dụng và sinh lại đầy đủ OpenAPI/types. Phần hiện thực tái sử dụng idempotency, phân trang, xử lý hết hạn và notification writer hiện có; bổ sung kiểm tra CV hiện hành, quyền đọc riêng tư và khóa giao dịch để phối hợp với đăng/sửa/đóng bài và xét duyệt cuộc thi.

OpenAI hỗ trợ soạn `ApplicationResolutionService`, bổ sung DTO/controller/Swagger và cập nhật tài liệu/OpenAPI sinh từ source. Giao dịch tái sử dụng xử lý hết hạn và thông báo, kiểm tra lại quyền và trạng thái sau khóa, ghi membership/suất/đơn bị ảnh hưởng nguyên tử và giữ kết quả khi gửi lại. Hoàng kiểm tra mã nguồn và thấy luồng nghiệp vụ đầy đủ, tuy nhiên, kiểm thử bằng sonarjs thì nhận thấy mật độ code, độ phức tạp cao, yêu cầu refactor. Theo phạm vi cải thiện cấu trúc do Hoàng phê duyệt, OpenAI hỗ trợ tách phần nạp/khóa ngữ cảnh và kiểm tra điều kiện ACCEPT thành các phương thức riêng trong cùng service. Luồng điều phối tiếp tục giữ một transaction, thứ tự khóa và thứ tự hiệu ứng nghiệp vụ hiện có.

Trong phạm vi quản lý đội hình được Hoàng phê duyệt, OpenAI hỗ trợ soạn `TeamMembershipService`, bổ sung endpoint rời đội/loại thành viên trong module Teams và cập nhật tài liệu/OpenAPI sinh từ source. Phần hiện thực kết thúc đúng lượt membership, kiểm tra quyền trưởng đội hiện tại, giữ lịch sử đơn và số suất duyệt, đồng thời phối hợp khóa membership với quyền chat hiện có mà không sửa module Messaging. Hoàng phụ trách review mã và quyết định bàn giao.

Hoàng mô tả và hướng dẫn phạm vi triển khai theo contract hiện có và chia công việc theo trách nhiệm, khả năng review. OpenAI hỗ trợ soạn DTO, API lưu/đọc hồ sơ, mapper và Swagger dùng chung trong `src/profiles/`, cùng tài liệu sử dụng và OpenAPI/types sinh từ source. Phần hiện thực thay thế hồ sơ trong một transaction, phân biệt tạo/cập nhật khi ghi đồng thời và giữ snapshot nhất quán khi đọc.

Hoàng thiết kế tách storage dùng chung, upload ngoài transaction, tái kiểm tra idempotency trước khi ghi DB, thu hồi hiệu lực chia sẻ qua `retiredAt` và đối soát object khi bảo trì thay vì thêm worker/schema mới. OpenAI hỗ trợ soạn `src/storage/`, nghiệp vụ CV trong Profiles và Applications, phần mở rộng tương thích ngược của `IdempotencyService`, cấu hình R2 mẫu, công cụ đối soát và tài liệu/OpenAPI sinh từ source. Hoàng phụ trách hoàn thiện và quyết định bàn giao.

Codex bổ sung cách gắn CA Supabase chỉ đọc trong `scripts/deploy-ec2.sh` và ghi cấu hình TLS riêng cho runtime và migration. Kiểm chứng cục bộ bằng hai Docker image của dự án với PostgreSQL yêu cầu TLS. Prisma áp dụng hai migration, node-postgres thực thi truy vấn trên kết nối TLS và Prisma từ chối hostname sai. Bảo Anh phụ trách cấu hình Supabase và rà kết quả phát hành trên EC2.

Codex bổ sung migration bảo vệ các bảng nghiệp vụ, quyền thực thi hàm tìm kiếm và ca kiểm tra RLS. Bảo Anh cấu hình thông tin kết nối PostgreSQL qua AWS Parameter Store. Quyền truy cập nghiệp vụ tiếp tục được kiểm tra ở NestJS khi dùng kết nối PostgreSQL trực tiếp.

Codex cập nhật script phát hành EC2 để nạp lại cấu hình container khi file môi trường hoặc CA thay đổi. Bảo Anh quản lý thông tin xác thực R2 theo phạm vi bucket riêng của Multition.

Codex hỗ trợ ưu tiên các cuộc thi còn hạn trong danh mục và giữ cùng mốc thời gian giữa các trang của một lần tải. Ca kiểm thử HTTP kiểm tra thứ tự của cuộc thi còn hạn, chưa công bố hạn và đã hết hạn trên PostgreSQL local.

### Sau pilot · Nộp lại sau khi tự rút đơn

Codex đồng bộ điều kiện đọc và ghi, thay chỉ mục duy nhất có điều kiện trong một giao dịch và cập nhật OpenAPI. Đơn đã rút được giữ lại, không tự chuyển quyền xem CV sang đơn mới. Kiểm tra trên nhánh sửa riêng từ API pilot với PostgreSQL tạm gồm migration, đối chiếu schema, kiểm tra contract, typecheck, build, 867 ca kiểm thử và 5 ca đồng thời. Ca R2 thật được bỏ qua. Không dùng dữ liệu người dùng thật để gửi đơn thử.
