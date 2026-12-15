# Multition API

Backend NestJS trên Express adapter, Node.js 24, TypeScript và Prisma ORM 7. Compose dùng PostgreSQL 18 cho local. Repo hiện có scaffold với health, readiness và OpenAPI.

Xem [AGENTS.md](AGENTS.md) khi bắt đầu issue với agent.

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
npm run db:seed
npm run dev
```

Cách dựng DB trống, bảng ràng buộc và ID demo nằm ở [prisma/SEED.md](prisma/SEED.md). Các chỗ schema khác EERD và chưa khớp OpenAPI nằm ở [prisma/EERD-CHANGES.md](prisma/EERD-CHANGES.md).

| URL local | Vai trò |
| --- | --- |
| `http://localhost:4000/health` | Kiểm tra API |
| `http://localhost:4000/ready` | Kiểm tra API kết nối được với PostgreSQL |
| `http://localhost:4000/api-docs` | Swagger UI của API đang chạy |

## Xác thực Supabase

- Đặt `SUPABASE_URL` là URL HTTPS của project. NestJS lấy khóa công khai tại `/auth/v1/.well-known/jwks.json` và kiểm tra chữ ký `ES256` hoặc `RS256`, issuer, audience `authenticated`, thời hạn và subject. [Supabase signing keys](https://supabase.com/docs/guides/auth/signing-keys)
- `ADMIN_USER_IDS` nhận danh sách UUID `sub` phân tách bằng dấu phẩy. Để trống nếu môi trường chưa có người quản trị.
- Module chứa endpoint cần đăng nhập import `AuthModule`, đặt `@UseGuards(SupabaseAuthGuard)` và đọc `req.auth` từ `AuthenticatedRequest`. Controller quản trị kiểm tra `req.auth.canModerateCompetitions`; các quyền còn lại do service nghiệp vụ quyết định.
- `test/auth.test.ts` gọi guard qua HTTP với JWKS và token ký cho test. Thêm `GET /v1/me` trong module hồ sơ khi Prisma có dữ liệu profile và metadata CV theo hợp đồng MVP.

## Schema, OpenAPI và kiểm thử

- [Hợp đồng API MVP v1](openapi/MVP-CONTRACT.md) ghi các endpoint, quyền và ca nghiệm thu theo nghiệp vụ đã chốt. [OpenAPI YAML của MVP](openapi/mvp-v1.yaml)
- Thêm model trong `prisma/schema.prisma` rồi dùng `npm run db:migrate -- --name <ten-migration>` với database dev. Commit các migration được tạo trong `prisma/migrations/`. CHECK, partial unique index và hàm SQL được viết tay trong migration. Sau khi migrate, chạy `npm run db:drift` để xác nhận schema và DB khớp nhau.
- Với database đã chạy scaffold SQL cũ, kiểm tra schema và dữ liệu trước khi áp dụng migration mới. Các tệp SQL cũ có trong Git history. Nhóm dùng Prisma Migrate cho schema nghiệp vụ.
- `npm run contracts:check` kiểm tra contract MVP và bản OpenAPI xuất từ controller NestJS. Commit `openapi/openapi.json` và types sinh trong `openapi/generated/`. `npm run contracts:sync` cập nhật cả `mvp-v1.d.ts` và `core-api.d.ts` bên mobile.
- Trần Nguyễn Kim Hoàng phụ trách module hồ sơ/CV, cuộc thi và admin, tuyển đội/ứng tuyển. Trương Hữu Quốc phụ trách Prisma, migrations, seed, chat và thông báo. Trần Nhật Bảo Anh phụ trách OpenAPI, nền tảng OAuth và tích hợp. [Phân công Assignment 3](https://github.com/Multition/multition-docs/blob/main/development/assignment-3-handoff.md)
- Chạy `npm run typecheck`, `npm test` và `npm run build`. Đặt `DATABASE_URL` trỏ vào database test để chạy kiểm tra readiness. CI tự cấp một PostgreSQL test riêng.

## Phát hành API

- GitHub Actions kiểm tra contract, test và build trước khi chạy thử runtime và migration image với PostgreSQL. Khi đã cấu hình hạ tầng phát hành, job deploy đẩy hai image đã kiểm chứng lên ECR và gọi AWS Systems Manager để triển khai lên EC2.
- Supabase Auth cấp token sau khi đăng nhập Google. NestJS xác thực token trước khi cấp quyền nghiệp vụ.
- Database cloud dùng Supabase PostgreSQL. Prisma chạy migration khi phát hành, sau đó kiểm tra `/ready`.
- CV lưu ở Cloudflare R2 private. API kiểm tra quyền theo đơn ứng tuyển và cấp link tải có thời hạn. Thông tin kết nối DB và quyền truy cập R2 nằm trong cấu hình backend.

Health và readiness trả `X-Multition-Revision` để xác nhận bản đang chạy. API gắn `X-Request-ID` vào phản hồi để đối chiếu với `req.id` trong log Pino.

[Kiến trúc Assignment 3](https://github.com/Multition/multition-docs/blob/main/architecture/assignment-3.md) · [Hạ tầng triển khai](https://github.com/Multition/multition-infra)
