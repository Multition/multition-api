# Multition API

Backend NestJS trên Express adapter, Node.js 24, TypeScript và Prisma ORM 7. Compose dùng PostgreSQL 18 cho local. Repo hiện có scaffold với health, readiness và OpenAPI.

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
npm run dev
```

| URL local | Vai trò |
| --- | --- |
| `http://localhost:4000/health` | Kiểm tra API |
| `http://localhost:4000/ready` | Kiểm tra API kết nối được với PostgreSQL |
| `http://localhost:4000/api-docs` | Swagger UI của API đang chạy |

## Schema, OpenAPI và kiểm thử

- [Hợp đồng API MVP v1](openapi/MVP-CONTRACT.md) ghi các endpoint, quyền và ca nghiệm thu theo nghiệp vụ đã chốt. [OpenAPI YAML của MVP](openapi/mvp-v1.yaml)
- Thêm model trong `prisma/schema.prisma` rồi dùng `npm run db:migrate -- --name <ten-migration>` với database dev. Commit các migration được tạo trong `prisma/migrations/`.
- Với database đã chạy scaffold SQL cũ, kiểm tra schema và dữ liệu trước khi áp dụng migration mới. Các tệp SQL cũ có trong Git history. Nhóm dùng Prisma Migrate cho schema nghiệp vụ.
- `npm run contracts:check` sinh và kiểm tra OpenAPI từ NestJS. Commit `openapi/openapi.json` và types sinh trong `openapi/generated/`. `npm run contracts:sync` cập nhật snapshot của mobile khi repo được clone cạnh API.
- Chạy `npm run typecheck`, `npm test` và `npm run build`. Đặt `DATABASE_URL` trỏ vào database test để chạy kiểm tra readiness. CI tự cấp một PostgreSQL test riêng.

## Kế hoạch cloud

- Chạy Docker trên AWS EC2. CI kiểm tra API, ECR lưu image và AWS Systems Manager thực hiện deploy khi hạ tầng sẵn sàng.
- Supabase Auth cấp token sau khi đăng nhập Google. NestJS xác thực token trước khi cấp quyền nghiệp vụ.
- Database cloud dùng Supabase PostgreSQL. Prisma chạy migration khi phát hành, sau đó kiểm tra `/ready`.
- CV lưu ở Cloudflare R2 private. API kiểm tra quyền theo đơn ứng tuyển và cấp link tải có thời hạn. Thông tin kết nối DB và quyền truy cập R2 nằm trong cấu hình backend.

[Kiến trúc và kế hoạch phát hành Assignment 3](https://github.com/Multition/multition-docs/blob/main/architecture/assignment-3.md)
