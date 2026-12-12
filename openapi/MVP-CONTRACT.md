# Hợp đồng API Multition MVP v1

**Nguồn triển khai** là [mvp-v1.yaml](mvp-v1.yaml), đặc tả OpenAPI 3.1 dựa trên nghiệp vụ Assignment 3 của Multition. Mobile dùng các kiểu request và response từ đặc tả này. Backend triển khai đúng mã lỗi, quyền và hành vi khi dữ liệu thay đổi đồng thời. [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.1.html)

[openapi.json](openapi.json) là bản xuất từ các controller NestJS. Trong scaffold hiện tại, Swagger tại `/api-docs` dùng bản này và mô tả `GET /health` cùng `GET /ready`. Contract nghiệp vụ dùng tiền tố `/v1`.

## Danh mục endpoint

| Method và đường dẫn | Thao tác |
| --- | --- |
| `GET /v1/me` | Lấy phiên Multition, trạng thái hoàn tất hồ sơ và metadata CV của chính mình. |
| `PUT /v1/me/profile` | Hoàn tất onboarding hoặc lưu toàn bộ hồ sơ chỉnh sửa được. |
| `GET /v1/profiles/{userId}` | Xem hồ sơ năng lực của người dùng đã biết ID từ luồng trong app. |
| `PUT /v1/me/cv` | Upload hoặc thay PDF qua NestJS. |
| `DELETE /v1/me/cv/{cvId}` | Gỡ đúng phiên bản CV đã chọn. |
| `POST /v1/me/cv/download-link` | Mở CV hiện tại của mình. |
| `GET /v1/competitions` | Xem cuộc thi nổi bật, tìm và lọc cuộc thi. |
| `GET /v1/competitions/{competitionId}` | Xem chi tiết, thể lệ quy mô đội và link chính thức. |
| `GET /v1/recruitment-posts` | Xem các bài còn tuyển, tìm hoặc lọc theo cuộc thi. |
| `POST /v1/recruitment-posts` | Đăng bài tuyển đầu tiên kèm tạo đội hoặc đăng thêm cho đội đang quản lý. |
| `GET /v1/recruitment-posts/{postId}` | Xem chi tiết bài và khả năng ứng tuyển của tài khoản hiện tại. |
| `PATCH /v1/recruitment-posts/{postId}` | Trưởng đội cập nhật bài đang mở. |
| `POST /v1/recruitment-posts/{postId}/close` | Trưởng đội đóng bài và trả các suất chưa lấp về hạn mức. |
| `GET /v1/me/teams` | Liệt kê đội đang tham gia. Lọc `role=CAPTAIN` để chọn đội đăng bài. |
| `GET /v1/teams/{teamId}` | Thành viên hiện tại xem đội hình, số suất và mã hội thoại. |
| `GET /v1/teams/{teamId}/recruitment-posts` | Trưởng đội xem bài mở và lịch sử tuyển của đội. |
| `DELETE /v1/teams/{teamId}/members/{membershipId}` | Thành viên tự rời hoặc trưởng đội loại thành viên. |
| `GET /v1/recruitment-posts/{postId}/applications` | Trưởng đội xem đơn đến theo bài và trạng thái. |
| `POST /v1/recruitment-posts/{postId}/applications` | Nộp đơn với lời nhắn và CV tùy chọn. |
| `GET /v1/me/applications` | Theo dõi các đơn đã gửi. |
| `GET /v1/applications/{applicationId}` | Chủ đơn hoặc trưởng đội xem chi tiết và trạng thái. |
| `POST /v1/applications/{applicationId}/withdraw` | Chủ đơn rút đơn đang chờ. |
| `POST /v1/applications/{applicationId}/decision` | Trưởng đội duyệt hoặc từ chối đơn. |
| `PUT /v1/applications/{applicationId}/cv-sharing` | Chủ đơn cấp hoặc thu hồi quyền chia sẻ CV khi đơn đang chờ. |
| `POST /v1/applications/{applicationId}/cv-download-link` | Mở CV của đơn nếu còn quyền tại thời điểm yêu cầu. |
| `GET /v1/chat-requests` | Xem yêu cầu trò chuyện đã gửi hoặc đã nhận. |
| `POST /v1/chat-requests` | Gửi yêu cầu trò chuyện kèm lời mở đầu. |
| `GET /v1/chat-requests/{requestId}` | Hai người liên quan xem yêu cầu và kết quả. |
| `POST /v1/chat-requests/{requestId}/decision` | Người nhận chấp nhận, bỏ qua hoặc chặn yêu cầu. |
| `GET /v1/conversations` | Xem các hội thoại đang có quyền truy cập. |
| `GET /v1/conversations/{conversationId}` | Lấy thông tin hội thoại cho màn chat. |
| `GET /v1/conversations/{conversationId}/messages` | Tải tin nhắn mới nhất hoặc phân trang lịch sử. |
| `POST /v1/conversations/{conversationId}/messages` | Gửi tin nhắn văn bản. |
| `GET /v1/notifications` | Xem hộp thông báo và tổng số chưa đọc. |
| `PATCH /v1/notifications/{notificationId}` | Đánh dấu một thông báo đã đọc bằng `{"read":true}`. |

## Phiên và quy ước client

- App đăng nhập Google, làm mới phiên và đăng xuất qua Supabase Auth. Gửi access token Supabase bằng `Authorization: Bearer <access_token>`. NestJS xác minh chữ ký bằng JWKS của project dùng khóa bất đối xứng, kiểm tra issuer, audience `authenticated`, hạn token và `sub`. API lấy quyền từ dữ liệu nghiệp vụ hiện tại. [Supabase Auth JWTs](https://supabase.com/docs/guides/auth/jwts)
- `GET /v1/me` dùng `sub` đã xác minh làm `userId`. Nếu `profile: null`, app mở onboarding. Tên hiển thị là dữ liệu tối thiểu. Các trường tùy chọn dùng `null` hoặc mảng rỗng theo schema, gồm `interests: []` khi bỏ qua chọn lĩnh vực. Các endpoint nghiệp vụ khác yêu cầu hồ sơ hoàn tất.
- Tất cả ID nghiệp vụ là UUID. JSON dùng `camelCase`, thời gian RFC 3339 UTC kết thúc bằng `Z`. App hiển thị giờ địa phương. Với `PATCH`, trường bị lược bỏ được giữ nguyên. `null` là giá trị hợp lệ tại các trường khai báo nullable. Chuỗi nhập được trim trước khi kiểm tra độ dài và chuỗi chỉ gồm khoảng trắng được xử lý theo schema của từng trường.
- Mỗi danh sách trả `items` và `nextCursor`. Mặc định 20 mục, tối đa 50. Dùng nguyên `nextCursor` cho cùng endpoint, tài khoản và bộ lọc. Đổi bộ lọc thì bỏ cursor và tải lại từ đầu. Khi danh sách thay đổi giữa các lần tải, app đồng bộ theo ID. Kết quả rỗng trả `200` với `items: []` và `nextCursor: null`.
- `201` dành cho lần tạo thành công, `200` trả dữ liệu hiện tại và `204` có body rỗng. Các response nghiệp vụ dùng `Cache-Control: no-store`. [HTTP Semantics](https://www.rfc-editor.org/rfc/rfc9110.html)

### Khám phá và tìm kiếm

Home dùng `GET /v1/competitions?featured=true` ở tab **Cuộc thi nổi bật** và `GET /v1/recruitment-posts` ở tab **Bài tuyển hiện tại**. Search dùng lại hai endpoint theo tab người dùng chọn. Kết hợp các tham số đã chọn bằng AND, ví dụ `category=MARKETING&mode=ONLINE`. Gỡ một tag thì bỏ đúng tham số tương ứng. App lưu trạng thái tìm kiếm và điều hướng khi mở `officialUrl` rồi quay lại.

Lọc theo lĩnh vực và hình thức tham gia. `q` khớp chuỗi con trong các trường được liệt kê ở OpenAPI, bỏ phân biệt hoa thường và dấu tiếng Việt, gồm `đ` và `d`. `locationLabel` hiển thị địa điểm hoặc phạm vi do nguồn chính thức công bố, ví dụ `Toàn quốc`. Hạn đăng ký chính thức là `registrationDeadlineAt`. Hạn nhận đơn tìm đội trên Multition là `closesAt`.

### Đăng bài, ứng tuyển và tham gia đội

1. **Đăng bài.** Request gửi đúng một trong `newTeam` và `teamId`. `newTeam` kèm `competitionId`, tên và quy mô mục tiêu. Một giao dịch tạo đội, tư cách trưởng đội, chat đội và bài đầu tiên. Dữ liệu đội hình chỉ gồm các tài khoản Multition đã xác nhận. Quy mô đội từ 2 trở lên và tuân theo giới hạn công bố nếu có.
2. **Giữ số suất.** `availableToPublish = targetTeamSize - confirmedMemberCount - openReservedSeats`. `openReservedSeats` là tổng `slotsTotal - slotsFilled` của các bài đang mở và còn hạn. Đội 3/4 người đang mở 1 suất có hạn mức đăng thêm bằng 0. Khi sửa số suất, tính hạn mức với các bài mở khác và số suất mới của bài đang sửa. Kiểm tra bên trong cùng thao tác ghi kể cả khi có hai yêu cầu đồng thời cho cùng một đội. Khi bài có đơn đầu tiên, khóa vai trò và số suất. Trưởng đội vẫn cập nhật nội dung của bài đang mở.
3. **Nộp đơn.** Một ứng viên có tối đa một đơn cho mỗi bài trong toàn bộ lịch sử. Nếu có đơn, trả `APPLICATION_EXISTS` và ID để app mở lại đơn. Nếu đã có đội cùng cuộc thi, trả `ALREADY_IN_TEAM`. Nếu bài dừng tuyển, trả `POST_NOT_OPEN`. `viewer.applyBlockedReason` trên chi tiết bài dùng cùng thứ tự ưu tiên. Sau khi nộp, app có thể về Home hoặc dùng `GET /v1/me/applications` để mở danh sách đã gửi.
4. **Xét đơn.** Đơn bắt đầu ở `PENDING`. Chủ đơn có thể chuyển sang `WITHDRAWN`. Trưởng đội có thể chuyển sang `REJECTED` hoặc `ACCEPTED`. Duyệt thành công cập nhật đơn, số suất, tư cách thành viên và các đơn bị ảnh hưởng trong một giao dịch. Backend kiểm tra lại quyền trưởng đội, trạng thái đơn, hạn tuyển, số suất, tổng số thành viên và tư cách của ứng viên.
5. **Kết thúc đơn đang chờ.** Đóng bài, hết hạn hoặc lấp đủ suất chuyển các đơn đang chờ của bài sang `CLOSED` cùng lý do `POST_CLOSED`, `POST_EXPIRED` hoặc `POST_FILLED`. Nếu một người gia nhập đội bằng duyệt đơn hoặc tạo đội mới, các đơn khác còn chờ của người đó trong cùng cuộc thi đóng với `ALREADY_IN_TEAM`. Đơn đã ở trạng thái cuối giữ nguyên kết quả đã ghi. Khi hai thao tác cạnh tranh, yêu cầu đến sau đọc kết quả đã được xác nhận trước khi quyết định.
6. **Hiệu lực của hạn tuyển.** Tại thời điểm server từ `closesAt` trở đi, bài đang mở có trạng thái hiệu lực `EXPIRED`. Kết quả đọc, kiểm tra suất, xét đơn và cấp link CV đều dùng trạng thái hiệu lực. Các đơn bị đóng vì hết hạn có `resolvedAt` bằng `closesAt`. Thông báo hết hạn được ghi một lần cho mỗi đơn khi trạng thái được xử lý.
7. **Rời đội.** Thành viên thường có thể tự rời hoặc được trưởng đội loại khỏi đội. Thao tác làm giảm `confirmedMemberCount` và thu hồi quyền chat đội ngay sau khi hoàn tất. `slotsFilled` đếm số lượt duyệt theo lịch sử của bài. Suất trống trở lại `availableToPublish`, đội có thể đăng bài tuyển mới. App dùng `membershipId` để thao tác trên đúng lượt tham gia.

### CV riêng tư

- Mỗi tài khoản có một CV hiện hành. App gửi một phần multipart tên `file` có kiểu `application/pdf`, tối đa 5.000.000 byte. NestJS kiểm tra nội dung PDF rồi lưu vào R2 private. Chỉ chuyển CV hiện hành và thu hồi quyền chia sẻ CV cũ sau khi lưu tệp mới thành công. Nếu upload thất bại, phiên bản hiện hành tiếp tục dùng được.
- Gửi `cvId` hiện hành trong đơn để chia sẻ đúng tệp. Chủ đơn gửi `{"cvId":null}` đến `cv-sharing` để thu hồi. Thay hoặc gỡ CV thu hồi các quyền chia sẻ gắn với CV đó. App cần người dùng chọn chia sẻ tệp mới. Trạng thái `canDownloadCv` phục vụ UI, API kiểm tra lại quyền cho mỗi lần cấp link. Trưởng đội chỉ được cấp link khi đơn còn `PENDING` và quyền chia sẻ còn hiệu lực.
- Link tải là URL GET có chữ ký tối đa 120 giây. App mở bằng URL đó. Link đã cấp có thể dùng tới khi hết hạn nếu tệp còn tồn tại. Giữ URL, token, nội dung CV và tin nhắn ngoài log, thông báo và cache lâu dài. [Cloudflare R2 presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/)

### Chat và thông báo

- Hai tài khoản có tối đa một yêu cầu `PENDING` hoặc một hội thoại 1–1 đã được chấp nhận. Lời mở đầu đi kèm yêu cầu. `ACCEPT` chuyển lời mở đầu vào lịch sử hội thoại đúng một lần. `IGNORE` đóng yêu cầu và người gửi có thể thử lại sau 24 giờ. `BLOCK` đóng yêu cầu và chặn yêu cầu trực tiếp mới theo cả hai chiều. Cả hai hành động trả `CLOSED`. Quyền chat đội dựa vào đội hình hiện tại.
- Dùng `GET /v1/conversations/{conversationId}/messages` khi mở màn hình, định kỳ khi màn chat active và khi app trở lại foreground. Nạp thêm lịch sử bằng cursor. Gộp tin nhắn theo ID. Nếu lần tải trang đầu mới nhất chưa gặp mốc đã có, tải các trang tiếp theo đến khi gặp mốc hoặc hết lịch sử.
- Trưởng đội nhận thông báo có đơn mới hoặc đơn bị rút. Ứng viên nhận kết quả duyệt, từ chối hoặc lý do đóng đơn khi mở đơn từ thông báo. Người nhận yêu cầu chat và người gửi yêu cầu được chấp nhận nhận thông báo tương ứng. Tin nhắn tạo thông báo cho người nhận đang có quyền đọc. Lời mở đầu đã có thông báo yêu cầu chat.
- Mở thông báo bằng `target.kind` và `target.id`. Nhóm sự kiện đơn trỏ tới `APPLICATION`, yêu cầu chat mới trỏ tới `CHAT_REQUEST`, yêu cầu được chấp nhận và tin mới trỏ tới `CONVERSATION`. Lấy trạng thái hiện tại qua endpoint chi tiết. Nếu mất quyền, app bỏ dữ liệu chat lưu trong bộ nhớ và hiển thị trạng thái không còn truy cập được. Đánh dấu đã đọc độc lập với việc tài nguyên đích còn khả dụng.

## Mã lỗi và gửi lại khi mất mạng

Lỗi trả `application/problem+json` với `type`, `title`, `status`, `code`, `detail` và `requestId`. App chọn nội dung VI hoặc EN theo `code`. `errors` có thể chứa lỗi từng trường, ví dụ `post.closesAt`. `resource` trả ID của tài nguyên mà người gọi có quyền mở, chẳng hạn đơn của chính họ hoặc hội thoại của cặp liên quan. [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.html)

Ví dụ lỗi `409` khi đội đã dùng hết hạn mức đăng thêm.

```json
{
  "type": "urn:multition:problem:team-capacity-exceeded",
  "title": "Team recruitment capacity exceeded",
  "status": 409,
  "code": "TEAM_CAPACITY_EXCEEDED",
  "detail": "All remaining team capacity is reserved by open posts.",
  "requestId": "req_5d39677b"
}
```

| HTTP | `code` | Cách xử lý chính |
| --- | --- | --- |
| 400 | `INVALID_REQUEST`, `INVALID_CURSOR` | Kiểm tra thân request, ID đường dẫn và header. Cursor sai hoặc khác bộ lọc thì tải lại trang đầu. |
| 401 | `UNAUTHENTICATED` | Làm mới phiên Supabase một lần. Mở đăng nhập nếu phiên đã hết hiệu lực. |
| 403 | `PROFILE_REQUIRED`, `FORBIDDEN` | Hoàn tất hồ sơ hoặc cập nhật lại trạng thái quyền đối với tài nguyên đang xem. |
| 404 | `NOT_FOUND` | Tài nguyên thiếu hoặc ngoài quyền đọc. Ví dụ truy cập chat sau khi bị loại khỏi đội. |
| 409 | `TEAM_CAPACITY_EXCEEDED`, `ALREADY_IN_TEAM`, `POST_FIELDS_LOCKED`, `POST_NOT_OPEN` | Tải lại bài hoặc đội để lấy hạn mức và trạng thái hiệu lực. |
| 409 | `APPLICATION_EXISTS`, `APPLICATION_NOT_PENDING`, `CV_NOT_CURRENT`, `CAPTAIN_CANNOT_LEAVE` | Mở đơn đã có, cập nhật trạng thái đơn hoặc chọn lại CV đang dùng. |
| 409 | `CHAT_REQUEST_PENDING`, `CHAT_REQUEST_NOT_PENDING`, `DIRECT_CONVERSATION_EXISTS`, `CHAT_UNAVAILABLE` | Mở yêu cầu hay hội thoại có sẵn nếu API trả `resource`. Nếu yêu cầu đã có quyết định, tải lại kết quả. |
| 409 | `IDEMPOTENCY_KEY_REUSED`, `REQUEST_IN_PROGRESS` | Giữ nguyên key và payload cho thao tác chưa biết kết quả. Tạo key mới cho hành động mới của người dùng. |
| 413, 415 | `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE` | Hướng dẫn chọn PDF trong giới hạn dung lượng hoặc gửi lại đúng kiểu request. |
| 422 | `VALIDATION_FAILED` | Hiển thị lỗi ở trường tương ứng. Ví dụ hạn tuyển đã qua hoặc số giờ tối thiểu lớn hơn số giờ tối đa. |
| 429, 503, 500 | `RATE_LIMITED`, `SERVICE_UNAVAILABLE`, `INTERNAL_ERROR` | Cho phép thử lại. Tuân theo `Retry-After` khi có và giữ `requestId` để đối chiếu lỗi. |

`403` dành cho quyền thao tác trên tài nguyên có thể xem hoặc khi cần hoàn tất hồ sơ. Với các bản ghi riêng tư như đơn của người khác, đội hình, chat và thông báo không thuộc người gọi, API trả `404`. Link CV không khả dụng cũng trả `404`.

Với upload CV, đăng bài, nộp đơn, tạo yêu cầu chat và gửi tin nhắn, app tạo một UUID `Idempotency-Key` cho mỗi hành động. Thử lại **cùng key và payload** nếu mất mạng. Key được xác định theo tài khoản, method và đường dẫn cụ thể. Payload JSON so theo nội dung sau khi giải mã, bỏ khác biệt thứ tự key. Upload so theo tên tệp và nội dung byte. Ghi kết quả chống lặp cùng thao tác thành công và giữ ít nhất 24 giờ. Request đầu trả `201` khi tạo mới. Lần gửi lại thành công trả `200` với tài nguyên hiện tại sau khi kiểm tra quyền đọc. Với CV đã thay hoặc gỡ, lần thử lại trả `CV_NOT_CURRENT`. Sau cửa sổ 24 giờ, app tải trạng thái hiện tại trước khi người dùng gửi lại một thao tác.

Rút đơn, đóng bài, xét đơn và xét yêu cầu chat nhận biết quyết định đã lưu. Gửi lại cùng quyết định trả kết quả hiện tại. Một quyết định mâu thuẫn với trạng thái cuối trả `409`. Khi cả hai thiết bị thao tác đồng thời, xác nhận tối đa một kết quả hợp lệ và ghi thông báo tương ứng một lần.

## Ca nghiệm thu theo contract

| Thao tác | Kết quả cần quan sát |
| --- | --- |
| Gửi lại lần đăng đầu với cùng key sau lỗi mạng | Cùng ID bài, một đội, một tư cách trưởng đội, một chat đội. |
| Đăng hoặc sửa đồng thời vào suất đăng cuối | Tổng suất mở cộng số thành viên luôn trong quy mô mục tiêu. Yêu cầu vượt trả `TEAM_CAPACITY_EXCEEDED`. |
| Nộp lại sau khi rút đơn | `409 APPLICATION_EXISTS` với ID đơn đã rút. |
| Duyệt hai người tranh suất cuối | Một đơn `ACCEPTED`. Đơn còn lại `CLOSED` với `POST_FILLED`. |
| Hai đội duyệt cùng một người | Một tư cách thành viên trong cuộc thi. Đơn thua `CLOSED` với `ALREADY_IN_TEAM`. |
| Đồng thời rút đơn và duyệt đơn | Một quyết định có hiệu lực. Thao tác đến sau nhận trạng thái cuối đã được ghi. |
| Kiểm tra bài quá hạn vẫn còn đơn trong hàng chờ | Bài `EXPIRED`, đơn `CLOSED` với `POST_EXPIRED`, suất trống có thể đăng lại. |
| Bỏ chia sẻ, thay CV hoặc xử lý xong đơn | Trưởng đội nhận `404` khi yêu cầu link mới. |
| Thành viên rời đội rồi mở lại hội thoại bằng ID cũ | API từ chối truy cập với `404`. Đơn đã duyệt và tin nhắn cũ vẫn thuộc lịch sử. |
| Gửi yêu cầu chat hai chiều đồng thời, sau đó bấm chấp nhận lại | Một yêu cầu đang chờ, một cuộc chat sau chấp nhận và một bản sao lời mở đầu. |
| Gửi lại tin nhắn do lỗi kết nối | Cùng ID tin nhắn và một lần tạo thông báo cho mỗi người nhận. |

## Dùng contract khi phát triển

Từ repo API, sau khi cài dependency bằng Node 24, chạy kiểm tra và sinh kiểu dữ liệu từ bản thiết kế.

```bash
npm exec -- redocly lint openapi/mvp-v1.yaml
npm exec -- openapi-typescript openapi/mvp-v1.yaml -o /tmp/multition-mvp-v1.d.ts
```

Backend dùng method, path, operation ID, DTO và status code theo YAML. Khi endpoint được triển khai, đối chiếu response thực tế với contract rồi dùng quy trình `contracts:check` và `contracts:sync` của repo để cập nhật bản xuất từ NestJS cho mobile.
