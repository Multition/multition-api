# Multition API

Backend NestJS trên Express adapter, Node.js 24, TypeScript, PostgreSQL 18 và Prisma ORM 7. Repo hiện có scaffold với health, readiness và OpenAPI. Các module nghiệp vụ được triển khai trên nền này.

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

- Thêm model trong `prisma/schema.prisma` rồi dùng `npm run db:migrate -- --name <ten-migration>` với database dev. Commit các migration được tạo trong `prisma/migrations/`.
- Với database đã chạy scaffold SQL cũ, kiểm tra schema và dữ liệu trước khi áp dụng migration mới. Các tệp SQL cũ có trong Git history. Nhóm dùng Prisma Migrate cho schema nghiệp vụ.
- `npm run contracts:check` sinh và kiểm tra OpenAPI từ NestJS. Commit `openapi/openapi.json` và types sinh trong `openapi/generated/`. `npm run contracts:sync` cập nhật snapshot của mobile khi repo được clone cạnh API.
- Chạy `npm run typecheck`, `npm test` và `npm run build`. Đặt `DATABASE_URL` trỏ vào database test để chạy kiểm tra readiness. CI tự cấp một PostgreSQL test riêng.

## Cloud

`render.yaml` mô tả API và PostgreSQL cùng region Singapore. Khi Blueprint được bật, Render deploy `main` sau khi CI đạt, chạy `npm run db:migrate:prod` ở pre-deploy và kiểm tra `/ready`. Blueprint dùng gói tính phí. Database URL lấy từ Render, còn thông tin đăng nhập hoặc token phát hành quản lý bằng secrets của môi trường tương ứng.

[Kiến trúc và kế hoạch phát hành Assignment 3](https://github.com/Multition/multition-docs/blob/main/architecture/assignment-3.md)
