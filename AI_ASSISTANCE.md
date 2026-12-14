# Khai báo hỗ trợ AI

Codex đã đề xuất kiến trúc NestJS và tạo bản đầu của scaffold, cấu hình Prisma, OpenAPI và kiểm thử nền. Phạm vi hiện tại gồm `src/`, `prisma/`, `scripts/export-openapi.ts`, `test/app.test.ts` và `.github/workflows/ci.yml`. Codex từng hỗ trợ soạn cấu hình cloud của phương án trước, hiện đã được thay bằng kế hoạch EC2.

Trong đợt bàn giao Assignment 3, Codex soạn phần cập nhật Home, Search và xác minh cuộc thi trong `openapi/mvp-v1.yaml`, `openapi/MVP-CONTRACT.md` và lệnh sinh/đồng bộ types. Nghiệp vụ dựa trên quyết định của nhóm và prototype Figma. Bảo Anh phụ trách duyệt contract và xác nhận bằng kiểm tra OpenAPI, TypeScript và response thực tế theo từng luồng.

Codex hỗ trợ viết `src/auth/` để xác minh JWT bằng JWKS, ánh xạ quyền quản trị theo cấu hình và trả lỗi theo hợp đồng MVP. `test/auth.test.ts` kiểm tra guard qua HTTP bằng khóa test. Bảo Anh phụ trách review, cấu hình project Supabase và xác nhận lại với phiên Google thật khi tích hợp module hồ sơ.

Nhóm đã chọn hướng NestJS và modular monolith. Người phụ trách cần ghi phần đã tự thực hiện, cách xác minh và mức đóng góp cuối cùng theo mục 5 của Assignment 3 sau khi review PR. Kết quả chạy tự động đính kèm tại PR là minh chứng kỹ thuật.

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

Trong issue migration và ràng buộc dữ liệu nghiệp vụ MVP, Claude Code (Opus) soạn `test/database-concurrency.test.ts`, lệnh `npm run test:concurrency` và mục "Kiểm tra giao dịch đồng thời" trong `prisma/SEED.md`. Test dựng hai giao dịch chồng nhau trên PostgreSQL 18.7 cho ba ca: hai lượt duyệt tranh suất cuối có `FOR UPDATE`, cùng tình huống nhưng không khóa (CHECK trả `23514`), và một người được hai đội cùng cuộc thi duyệt cùng lúc (`23505`). Ba test đạt. Khi bỏ `FOR UPDATE`, ca đầu fail đúng như dự kiến. Test không nằm trong `npm test` vì phải commit dữ liệu tạm; chạy song song với `npm test` đã fail 4/8 lần. Trương Hữu Quốc cần review và ghi phần tự thực hiện cùng mức đóng góp.
