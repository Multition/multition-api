# Khai báo hỗ trợ AI

Codex đã đề xuất kiến trúc NestJS và tạo bản đầu của scaffold, cấu hình Prisma, OpenAPI và kiểm thử nền. Phạm vi hiện tại gồm `src/`, `prisma/`, `scripts/export-openapi.ts`, `test/app.test.ts` và `.github/workflows/ci.yml`. Codex từng hỗ trợ soạn cấu hình cloud của phương án trước, hiện đã được thay bằng kế hoạch EC2.

Trong đợt bàn giao Assignment 3, Codex soạn phần cập nhật Home, Search và xác minh cuộc thi trong `openapi/mvp-v1.yaml`, `openapi/MVP-CONTRACT.md` và lệnh sinh/đồng bộ types. Nghiệp vụ dựa trên quyết định của nhóm và prototype Figma. Bảo Anh phụ trách duyệt contract và xác nhận bằng kiểm tra OpenAPI, TypeScript và response thực tế theo từng luồng.

Codex hỗ trợ viết `src/auth/` để xác minh JWT bằng JWKS, ánh xạ quyền quản trị theo cấu hình và trả lỗi theo hợp đồng MVP. `test/auth.test.ts` kiểm tra guard qua HTTP bằng khóa test. Bảo Anh phụ trách review, cấu hình project Supabase và xác nhận lại với phiên Google thật khi tích hợp module hồ sơ.

Codex tạo bản đầu workflow kiểm chứng Docker image và triển khai AWS qua SSM (`.github/workflows/ci.yml`, `scripts/*-api.sh`, `scripts/smoke-images.sh`, `scripts/deploy-ec2.sh`, `scripts/release-aws.sh`). Codex bổ sung revision header và request ID để đối chiếu khi kiểm thử. Bảo Anh phụ trách review quy trình, chọn môi trường phát hành và ghi kết quả kiểm chứng trên AWS cùng link workflow sau khi chạy.

Nhóm đã chọn hướng NestJS và modular monolith. Người phụ trách cần ghi phần đã tự thực hiện, cách xác minh và mức đóng góp cuối cùng theo mục 5 của Assignment 3 sau khi review PR. Kết quả chạy tự động đính kèm tại PR là minh chứng kỹ thuật.
