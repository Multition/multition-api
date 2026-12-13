# Multition API

## Đọc trước khi làm issue

1. Đọc `../multition-docs/development/assignment-3-handoff.md` để biết sản phẩm, vai trò, mốc bàn giao và issue đầu tiên. Đặc tả nghiệp vụ và EERD nằm trong `../multition-docs/architecture/`. Nếu chỉ mở repo API, dùng [tài liệu bàn giao](https://github.com/Multition/multition-docs/blob/main/development/assignment-3-handoff.md).
2. Đọc [OpenAPI MVP](openapi/mvp-v1.yaml) cho HTTP, [hợp đồng API](openapi/MVP-CONTRACT.md) cho quyền, giao dịch, retry và ca nghiệm thu. [README](README.md) ghi cách chạy local.
3. Phân biệt contract MVP dự kiến và Swagger của API đang chạy. Tệp sinh ra nằm trong `openapi/generated/`. Dùng lệnh sinh lại khi source đổi.

## Phạm vi trong repo

- **Hoàng** phụ trách NestJS cho hồ sơ/CV, cuộc thi và admin, đội, bài tuyển, đơn và membership. Issue đầu tiên là API đọc cuộc thi và bài tuyển.
- **Quốc** phụ trách Prisma schema, migrations, seed và backend chat/thông báo. Issue đầu tiên là schema và dữ liệu demo cho luồng khám phá. Hai người phối hợp khi thay schema hoặc logic ghi dữ liệu qua nhiều module.
- **Bảo Anh** phụ trách OAuth, hợp đồng API, hạ tầng, CI/CD và tích hợp. Nếu một issue cần đổi payload, quyền hoặc mã lỗi, nêu thay đổi và lý do để cả API và mobile cùng cập nhật.
- Giữ NestJS modular monolith. Controller xử lý HTTP, service thực thi nghiệp vụ, Prisma truy cập PostgreSQL. Giao dịch duyệt và giữ suất phải tuân theo các ca cạnh tranh trong hợp đồng API.

## Kiểm tra trước khi bàn giao

Chạy `npm run db:generate`, `npm run contracts:check`, `npm run typecheck`, `npm test` và `npm run build`. Ca kiểm thử có DB chạy với PostgreSQL local hoặc database test. Khi thay schema, kiểm tra migrations từ DB trống. Khi cập nhật kiểu cho mobile bên cạnh, chạy `npm run contracts:sync`.

Ghi phần thực sự đã chạy, các ca chưa kiểm chứng và hướng dẫn dùng fixture. Khai báo hỗ trợ đáng kể trong [AI_ASSISTANCE.md](AI_ASSISTANCE.md) để thành viên rà soát và xác minh.
