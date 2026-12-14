# Khai báo hỗ trợ AI

Codex đã đề xuất kiến trúc NestJS và tạo bản đầu của scaffold, cấu hình Prisma, OpenAPI và kiểm thử nền. Phạm vi hiện tại gồm `src/`, `prisma/`, `scripts/export-openapi.ts`, `test/app.test.ts` và `.github/workflows/ci.yml`. Codex từng hỗ trợ soạn cấu hình cloud của phương án trước, hiện đã được thay bằng kế hoạch EC2.

Trong đợt bàn giao Assignment 3, Codex soạn phần cập nhật Home, Search và xác minh cuộc thi trong `openapi/mvp-v1.yaml`, `openapi/MVP-CONTRACT.md` và lệnh sinh/đồng bộ types. Nghiệp vụ dựa trên quyết định của nhóm và prototype Figma. Bảo Anh phụ trách duyệt contract và xác nhận bằng kiểm tra OpenAPI, TypeScript và response thực tế theo từng luồng.

Codex hỗ trợ viết `src/auth/` để xác minh JWT bằng JWKS, ánh xạ quyền quản trị theo cấu hình và trả lỗi theo hợp đồng MVP. `test/auth.test.ts` kiểm tra guard qua HTTP bằng khóa test. Bảo Anh phụ trách review, cấu hình project Supabase và xác nhận lại với phiên Google thật khi tích hợp module hồ sơ.

Nhóm đã chọn hướng NestJS và modular monolith. Người phụ trách cần ghi phần đã tự thực hiện, cách xác minh và mức đóng góp cuối cùng theo mục 5 của Assignment 3 sau khi review PR. Kết quả chạy tự động đính kèm tại PR là minh chứng kỹ thuật.

Trong issue schema và dữ liệu demo cho luồng khám phá, Claude Code (Opus) đề xuất và soạn `prisma/schema.prisma`, migration `discovery_schema` gồm cả ràng buộc viết tay, `prisma/demo-data.ts`, `prisma/demo-seed.ts`, `prisma/seed.ts`, `src/lib/competition-url.ts`, các test `test/database-schema.test.ts` và `test/competition-url.test.ts`, cùng `prisma/SEED.md`. Bản nháp được kiểm chứng trên PostgreSQL 18.7 từ `multition-infra/compose.dev.yaml` với volume mới: migrate từ DB trống, `db:drift` và `prisma migrate dev` với shadow DB không sinh thay đổi, seed chạy hai lần cho cùng kết quả, typecheck, build và 32 test đạt. Trương Hữu Quốc cần review quyết định schema và ghi phần tự thực hiện cùng mức đóng góp.
