# Hợp đồng API Multition MVP v1

**Nguồn triển khai** là [mvp-v1.yaml](mvp-v1.yaml), đặc tả OpenAPI 3.1 dựa trên nghiệp vụ Assignment 3 của Multition. Mobile dùng các kiểu request và response từ đặc tả này. Backend triển khai đúng mã lỗi, quyền và hành vi khi dữ liệu thay đổi đồng thời. [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.1.html)

[openapi.json](openapi.json) là bản xuất từ các controller NestJS. Swagger tại `/api-docs` trình bày các endpoint đã hiện thực, gồm kiểm tra sức khỏe, `GET /v1/me`, đọc cuộc thi, đọc, đăng, sửa và đóng bài tuyển, đọc đội hình và lịch sử tuyển, yêu cầu chat, hội thoại và tin nhắn. Contract nghiệp vụ dùng tiền tố `/v1`.

## Danh mục endpoint

| Method và đường dẫn | Thao tác |
| --- | --- |
| `GET /v1/me` | Lấy phiên Multition, trạng thái hoàn tất hồ sơ và metadata CV của chính mình. |
| `PUT /v1/me/profile` | Hoàn tất onboarding hoặc lưu toàn bộ hồ sơ chỉnh sửa được. |
| `GET /v1/profiles/{userId}` | Xem hồ sơ năng lực của người dùng đã biết ID từ luồng trong app. |
| `PUT /v1/me/cv` | Upload hoặc thay PDF qua NestJS. |
| `DELETE /v1/me/cv/{cvId}` | Gỡ đúng phiên bản CV đã chọn. |
| `POST /v1/me/cv/download-link` | Mở CV hiện tại của mình. |
| `GET /v1/competitions` | Xem cuộc thi nổi bật hoặc tìm cuộc thi đã xác minh theo từ khóa. |
| `GET /v1/competitions/{competitionId}` | Xem chi tiết, thể lệ quy mô đội và link chính thức. |
| `GET /v1/admin/competitions` | Admin xem hàng chờ đề xuất. |
| `GET /v1/admin/competitions/{competitionId}` | Admin xem chi tiết bản ghi và bài tuyển liên quan. |
| `PATCH /v1/admin/competitions/{competitionId}` | Admin xác minh, chỉnh thông tin, gộp trùng hoặc từ chối đề xuất. |
| `GET /v1/recruitment-posts` | Tìm đội đang tuyển theo từ khóa hoặc lấy bài tuyển theo ID cuộc thi. |
| `POST /v1/recruitment-posts` | Đăng bài đầu tiên và tạo đội, kèm đề xuất cuộc thi khi cần, hoặc đăng thêm cho đội đang quản lý. |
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
| `PATCH /v1/chat-requests/{requestId}/read` | Người nhận đánh dấu yêu cầu đã đọc. |
| `POST /v1/chat-requests/{requestId}/decision` | Người nhận chấp nhận, bỏ qua hoặc chặn yêu cầu. |
| `GET /v1/conversations` | Xem các hội thoại đang có quyền truy cập. |
| `GET /v1/conversations/unread` | Liệt kê ID hội thoại và yêu cầu đến đang chờ có nội dung chưa đọc. |
| `GET /v1/conversations/{conversationId}` | Lấy thông tin hội thoại cho màn chat. |
| `GET /v1/conversations/{conversationId}/messages` | Tải tin nhắn mới nhất hoặc phân trang lịch sử. |
| `POST /v1/conversations/{conversationId}/messages` | Gửi tin nhắn văn bản. |
| `PATCH /v1/conversations/{conversationId}/read` | Đánh dấu nội dung đã đọc tới `messageId` mà app vừa hiển thị. |
| `GET /v1/notifications` | Xem hộp thông báo và tổng số chưa đọc. |
| `PATCH /v1/notifications/{notificationId}` | Đánh dấu một thông báo đã đọc bằng `{"read":true}`. |
| `DELETE /v1/notifications/{notificationId}` | Xóa thông báo khỏi hộp của người nhận. |

## Phiên và quy ước client

- App đăng nhập Google, làm mới phiên và đăng xuất qua Supabase Auth. Gửi access token Supabase bằng `Authorization: Bearer <access_token>`. NestJS xác minh chữ ký bằng JWKS của project dùng khóa bất đối xứng, kiểm tra issuer, audience `authenticated`, hạn token và `sub`. API lấy quyền từ dữ liệu nghiệp vụ hiện tại. [Supabase Auth JWTs](https://supabase.com/docs/guides/auth/jwts)
- `GET /v1/me` dùng `sub` đã xác minh làm `userId`. Nếu `profile: null`, app mở onboarding. Các trường tùy chọn dùng `null` hoặc mảng rỗng theo schema, gồm `interests: []` khi bỏ qua chọn lĩnh vực. `canModerateCompetitions` quyết định có hiển thị lối vào màn admin. NestJS kiểm tra quyền tại mỗi endpoint admin từ danh sách `sub` được cấp vai trò trong cấu hình backend. Các endpoint nghiệp vụ yêu cầu hồ sơ hoàn tất.
- Tất cả ID nghiệp vụ là UUID. JSON dùng `camelCase`, thời gian RFC 3339 UTC kết thúc bằng `Z`. App hiển thị giờ địa phương. Với `PATCH`, trường bị lược bỏ được giữ nguyên. `null` là giá trị hợp lệ tại các trường khai báo nullable. Chuỗi nhập được trim trước khi kiểm tra độ dài và chuỗi chỉ gồm khoảng trắng được xử lý theo schema của từng trường.
- Mỗi danh sách trả `items` và `nextCursor`. Mặc định 20 mục, tối đa 50. Dùng nguyên `nextCursor` cho cùng endpoint, tài khoản và tham số truy vấn. Khi đổi từ khóa hoặc tham số, tải lại từ trang đầu. Khi danh sách thay đổi giữa các lần tải, app đồng bộ theo ID. Kết quả rỗng trả `200` với `items: []` và `nextCursor: null`.
- `201` dành cho lần tạo thành công, `200` trả dữ liệu hiện tại và `204` có body rỗng. Các response nghiệp vụ dùng `Cache-Control: no-store`. [HTTP Semantics](https://www.rfc-editor.org/rfc/rfc9110.html)

### Khám phá và tìm kiếm

1. **Home.** `GET /v1/competitions?featured=true` tải một danh sách cuộn dọc. Các nút lĩnh vực trên Home truyền `category` cho cùng danh sách. Từ chi tiết cuộc thi, mục **Các đội thi đang tuyển** gọi `GET /v1/recruitment-posts?competitionId=...`. Chạm vào một bài để xem chi tiết rồi ứng tuyển. Quay lại từ nguồn chính thức giữ ngữ cảnh.
2. **Search.** Hai tab **Đội đang tuyển** và **Cuộc thi** dùng `q` trên endpoint tương ứng. Đổi tab do người dùng chủ động. Thanh tìm cố định khi cuộn. `q` khớp chuỗi con, bỏ phân biệt hoa thường và dấu tiếng Việt, gồm `đ` và `d`. Phạm vi khớp gồm tên cuộc thi và ban tổ chức ở tab **Cuộc thi**, tên đội, vai trò, kỹ năng và tên cuộc thi ở tab **Đội đang tuyển**.
3. **Hiển thị.** Danh mục cuộc thi, chi tiết cuộc thi và gợi ý khi đăng bài lấy các bản ghi `VERIFIED`. Cuộc thi `PENDING_VERIFICATION` xuất hiện dưới dạng thông tin đính kèm trên bài tuyển hoặc đơn liên quan. Search vẫn trả về các bài tuyển còn mở của cuộc thi đó ở tab **Đội đang tuyển**. Khi tra bằng ID cuộc thi chưa xác minh qua endpoint danh mục hoặc danh sách đội theo cuộc thi, API trả `404`.
4. **Ngày và địa điểm.** `locationLabel` ghi địa điểm hoặc phạm vi do nguồn chính thức công bố. `registrationDeadlineAt` là hạn đăng ký cuộc thi. `closesAt` là hạn nhận đơn tìm đội.
5. **Thứ tự cuộc thi.** Danh mục ưu tiên cuộc thi còn hạn, rồi đến cuộc thi chưa công bố hạn và cuộc thi đã hết hạn. Trong từng nhóm, sắp theo hạn tăng dần và ID để phân trang ổn định. Mốc xác định còn hạn được giữ nguyên trong các trang của cùng một lần tải.

### Đề xuất và xác minh cuộc thi

1. Khi tìm không thấy, trưởng đội điền tên cuộc thi, ban tổ chức, lĩnh vực và link nguồn HTTPS ngay trong form đăng bài. `newTeam` nhận đúng một trong `competitionId` đã xác minh hoặc `competitionProposal`. Nguồn demo đầu kỳ do nhóm seed với ID ổn định và trạng thái `VERIFIED`.
2. Đăng bài và tạo hoặc dùng lại bản ghi `PENDING_VERIFICATION` diễn ra cùng giao dịch tạo đội, tư cách trưởng đội, chat và bài tuyển. Đối chiếu URL nguồn sau khi chuẩn hóa host, cổng mặc định và bỏ fragment, giữ path và query. Nếu trùng URL đang chờ, dùng cùng ID và giữ thông tin đề xuất gốc cho admin kiểm tra. Nếu trùng URL cuộc thi đã xác minh, trả `409 COMPETITION_ALREADY_EXISTS` với `resource.kind = COMPETITION` và ID để app chọn lại mà vẫn giữ dữ liệu đã điền. URL trùng ở hai kỳ thi khác nhau cần nguồn riêng phù hợp với từng kỳ. Tiêu đề tương tự dùng để gợi ý, URL không khớp do admin xem xét gộp.
3. Bài tuyển mới lên Search ngay nếu còn mở. Ứng viên gửi, theo dõi và rút đơn như bình thường. Trưởng đội có thể xem và từ chối đơn theo quy tắc hiện có. Khi trưởng đội bấm chấp nhận trước xác minh, API trả `409 COMPETITION_NOT_VERIFIED`, giữ nguyên đơn và số suất.
4. **Xác minh và chỉnh sửa.** `VERIFY` chuyển bản ghi đang chờ sang `VERIFIED` và cập nhật thông tin cùng lúc. `UPDATE` chỉnh bản ghi đã xác minh. Bài tuyển và đơn đọc thông tin mới từ cùng ID. `featured` do admin quyết định, mặc định của đề xuất là `false`. Khi sửa giới hạn quy mô, API trả `422` nếu giới hạn không hợp lệ hoặc mâu thuẫn với quy mô của đội hiện tại. Nếu URL sửa trùng một bản ghi đang chờ hoặc đã xác minh, trả `409 COMPETITION_ALREADY_EXISTS` với ID của bản ghi đó cho admin.
5. **Gộp trùng.** `MERGE` chuyển đội phù hợp sang một ID đích `VERIFIED`. Bài và đơn giữ ID cũ, đọc cuộc thi qua đội. Các đơn đang chờ trên đội vừa chuyển của ứng viên đã có đội ở đích, và các đơn đang chờ khác của trưởng đội vừa chuyển vào đích, đóng với `ALREADY_IN_TEAM`. Nếu trưởng đội đã có đội ở đích, hoặc quy mô đội không phù hợp, trả `409 COMPETITION_MERGE_CONFLICT` và chưa thay đổi dữ liệu. Khi admin gửi lại với `closeConflictingTeams: true`, chỉ các đội xung đột được giữ ở nguồn, đóng bài còn mở và đơn đang chờ với mã `COMPETITION_MERGE_CONFLICT`. Giữ tư cách thành viên, ID chat và lịch sử của các đội. Ghi `MERGED` và ID đích trên bản ghi nguồn.
6. **Từ chối.** `REJECT` yêu cầu lý do hiển thị cho trưởng đội và ứng viên. Cập nhật cuộc thi thành `REJECTED`, đóng bài còn mở và đóng đơn đang chờ với `COMPETITION_REJECTED`. Các đội, đơn và chat đã lưu vẫn xem được theo quyền hiện có. Bài mới trên đội của nguồn đã từ chối hoặc gộp trả `409 COMPETITION_NOT_RECRUITABLE`. Xử lý các bài đã hết hạn trước khi áp dụng kết quả xác minh cho các bài còn mở.
7. Xác minh, gộp hoặc từ chối cập nhật cùng giao dịch với các thay đổi đội, bài, đơn và thông báo liên quan. Quyền và ràng buộc đội được kiểm tra lại tại thời điểm ghi. Gửi lại cùng kết quả đã ghi trả bản ghi hiện tại và giữ nguyên các hiệu ứng đã xử lý. Quyết định mâu thuẫn trên đề xuất đã xử lý trả `409 COMPETITION_REVIEW_RESOLVED`. Muốn chỉnh tiếp dữ liệu của cuộc thi đã xác minh dùng `UPDATE`.

### Đăng bài, ứng tuyển và tham gia đội

1. **Đăng bài.** Request gửi đúng một trong `newTeam` và `teamId`. `newTeam` kèm tên, quy mô mục tiêu và lựa chọn cuộc thi hoặc đề xuất như trên. Dữ liệu đội hình chỉ gồm các tài khoản Multition đã xác nhận. Quy mô đội từ 2 trở lên và tuân theo giới hạn công bố nếu có.
2. **Giữ số suất.** `availableToPublish = targetTeamSize - confirmedMemberCount - openReservedSeats`. `openReservedSeats` là tổng `slotsTotal - slotsFilled` của các bài đang mở và còn hạn. Đội 3/4 người đang mở 1 suất có hạn mức đăng thêm bằng 0. Khi sửa số suất, tính hạn mức với các bài mở khác và số suất mới của bài đang sửa. Kiểm tra bên trong cùng thao tác ghi kể cả khi có hai yêu cầu đồng thời cho cùng một đội. Khi bài có đơn đầu tiên, khóa vai trò và số suất. Trưởng đội vẫn cập nhật nội dung của bài đang mở.
3. **Nộp đơn.** Mỗi ứng viên có tối đa một đơn đang chờ cho mỗi bài. Giữ lịch sử đơn tự rút (`WITHDRAWN`), đơn đã chấp nhận sau khi tư cách thành viên kết thúc và đơn đã đóng với lý do `ALREADY_IN_TEAM`. Sau khi rút, nếu đủ điều kiện nộp lại thì `viewer.canReapply` là `true`, `applicationId` và `applyBlockedReason` đều là `null`. Đơn mới cần khóa idempotency mới và quyết định chia sẻ CV riêng. Ứng viên có thể tạo đơn mới cho bài còn nhận đơn nếu hiện chưa có đội trong cuộc thi. Đơn cũ thuộc các trạng thái còn lại chặn thao tác với `APPLICATION_EXISTS`. `viewer.applyBlockedReason` trên chi tiết bài dùng cùng quy tắc với thao tác ghi.
4. **Xét đơn.** Đơn bắt đầu ở `PENDING`. Chủ đơn có thể chuyển sang `WITHDRAWN`. Trưởng đội có thể từ chối đơn, hoặc chấp nhận khi cuộc thi đã xác minh. Duyệt thành công cập nhật đơn, số suất, tư cách thành viên và các đơn bị ảnh hưởng trong một giao dịch. Backend kiểm tra lại quyền trưởng đội, trạng thái đơn, xác minh cuộc thi, hạn tuyển, số suất, tổng số thành viên và tư cách của ứng viên.
5. **Kết thúc đơn đang chờ.** Đóng bài, hết hạn hoặc lấp đủ suất chuyển các đơn đang chờ của bài sang `CLOSED` cùng lý do `POST_CLOSED`, `POST_EXPIRED` hoặc `POST_FILLED`. Nếu một người gia nhập đội bằng duyệt đơn hoặc tạo đội mới, các đơn khác còn chờ của người đó trong cùng cuộc thi đóng với `ALREADY_IN_TEAM`. Đơn đã ở trạng thái cuối giữ nguyên kết quả đã ghi. Khi hai thao tác cạnh tranh, yêu cầu đến sau đọc kết quả đã được xác nhận trước khi quyết định.
6. **Hiệu lực của hạn tuyển.** Tại thời điểm server từ `closesAt` trở đi, bài đang mở có trạng thái hiệu lực `EXPIRED`. Kết quả đọc, kiểm tra suất, xét đơn và cấp link CV đều dùng trạng thái hiệu lực. Các đơn bị đóng vì hết hạn có `resolvedAt` bằng `closesAt`. Thông báo hết hạn được ghi một lần cho mỗi đơn khi trạng thái được xử lý.
7. **Rời đội.** Thành viên thường có thể tự rời hoặc được trưởng đội loại khỏi đội. Thao tác làm giảm `confirmedMemberCount` và thu hồi quyền chat đội ngay sau khi hoàn tất. Khi trưởng đội loại thành viên, người đó nhận `TEAM_MEMBER_REMOVED` trỏ tới đơn đã được chấp nhận. `membershipEndedAt` cho biết lượt tham gia đã kết thúc. `slotsFilled` đếm số lượt duyệt theo lịch sử của bài, còn suất trống trở lại `availableToPublish` để đội có thể mở bài tuyển mới.

### CV riêng tư

- Mỗi tài khoản có một CV hiện hành. App gửi một phần multipart tên `file` có kiểu `application/pdf`, tối đa 5.000.000 byte. NestJS kiểm tra nội dung PDF rồi lưu vào R2 private. Chỉ chuyển CV hiện hành và thu hồi quyền chia sẻ CV cũ sau khi lưu tệp mới thành công. Nếu upload thất bại, phiên bản hiện hành tiếp tục dùng được.
- Gửi `cvId` hiện hành trong đơn để chia sẻ đúng tệp. Chủ đơn gửi `{"cvId":null}` đến `cv-sharing` để thu hồi. Thay hoặc gỡ CV thu hồi các quyền chia sẻ gắn với CV đó. App cần người dùng chọn chia sẻ tệp mới. Trạng thái `canDownloadCv` phục vụ UI, API kiểm tra lại quyền cho mỗi lần cấp link. Trưởng đội chỉ được cấp link khi đơn còn `PENDING` và quyền chia sẻ còn hiệu lực.
- Link tải là URL GET có chữ ký tối đa 120 giây. App mở bằng URL đó. Link đã cấp có thể dùng tới khi hết hạn nếu tệp còn tồn tại. Giữ URL, token, nội dung CV và tin nhắn ngoài log, thông báo và cache lâu dài. [Cloudflare R2 presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/)

### Chat và thông báo

- Hai tài khoản có tối đa một yêu cầu `PENDING` hoặc một hội thoại 1–1 đã được chấp nhận. Lời mở đầu đi kèm yêu cầu. `ACCEPT` chuyển lời mở đầu vào lịch sử hội thoại đúng một lần. `IGNORE` đóng yêu cầu và người gửi có thể thử lại sau 24 giờ. `BLOCK` đóng yêu cầu và chặn yêu cầu trực tiếp mới theo cả hai chiều. Cả hai hành động trả `CLOSED`. Quyền chat đội dựa vào đội hình hiện tại.
- Dùng `GET /v1/conversations/{conversationId}/messages` khi mở màn hình, định kỳ khi màn chat active và khi app trở lại foreground. Nạp thêm lịch sử bằng cursor. Gộp tin nhắn theo ID. Nếu lần tải trang đầu mới nhất chưa gặp mốc đã có, tải các trang tiếp theo đến khi gặp mốc hoặc hết lịch sử.
- Trưởng đội nhận thông báo có đơn mới hoặc đơn bị rút. Ứng viên nhận kết quả hoặc thông báo bị loại. Sự kiện chat xuất hiện trong hộp thông báo khi có yêu cầu trò chuyện đến. Tin nhắn thường đánh dấu hội thoại chưa đọc trong mục Tin nhắn. Badge Trang chủ cộng số hội thoại và yêu cầu đến chưa đọc, mỗi mục tính một lần.
- Mở sự kiện đơn qua `APPLICATION`, yêu cầu chat qua `CHAT_REQUEST` và quyết định xác minh qua `RECRUITMENT_POST`. Nếu mất quyền chat đội, app bỏ dữ liệu chat đang hiển thị. Xóa thông báo dùng trạng thái ẩn phía server và chỉ tác động hộp của người nhận. Đọc hội thoại cập nhật tới tin nhắn đã hiển thị để giữ trạng thái chưa đọc cho tin đến sau.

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
| 400 | `INVALID_REQUEST`, `INVALID_CURSOR` | Kiểm tra thân request, ID đường dẫn và header. Cursor sai hoặc khác truy vấn thì tải lại trang đầu. |
| 401 | `UNAUTHENTICATED` | Làm mới phiên Supabase một lần. Mở đăng nhập nếu phiên đã hết hiệu lực. |
| 403 | `PROFILE_REQUIRED`, `FORBIDDEN` | Hoàn tất hồ sơ hoặc cập nhật lại trạng thái quyền đối với tài nguyên đang xem. |
| 404 | `NOT_FOUND` | Tài nguyên thiếu hoặc ngoài quyền đọc. Ví dụ truy cập chat sau khi bị loại khỏi đội. |
| 409 | `TEAM_CAPACITY_EXCEEDED`, `ALREADY_IN_TEAM`, `POST_FIELDS_LOCKED`, `POST_NOT_OPEN` | Tải lại bài hoặc đội để lấy hạn mức và trạng thái hiệu lực. |
| 409 | `COMPETITION_ALREADY_EXISTS`, `COMPETITION_NOT_VERIFIED`, `COMPETITION_NOT_RECRUITABLE` | Chọn lại ID cuộc thi được trả về, chờ xác minh trước khi nhận thành viên hoặc mở lại trang quản lý để xem kết quả xác minh. |
| 409 | `COMPETITION_REVIEW_RESOLVED`, `COMPETITION_MERGE_CONFLICT` | Tải lại đề xuất hoặc xác nhận đóng những bài thuộc đội xung đột. |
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
| Home và Search mở cùng một cuộc thi đã xác minh | Cùng ID, mỗi chi tiết hiển thị đúng các bài còn tuyển. Search nhận từ khóa và giữ tab đang chọn. |
| Đề xuất cuộc thi khi đăng bài lần đầu | Bài lên Search → Đội đang tuyển ngay. Cuộc thi chưa vào danh mục, tra trực tiếp ID qua endpoint danh mục trả `404`. |
| Gửi đơn và chấp nhận khi cuộc thi đang chờ xác minh | Gửi đơn thành công. Chấp nhận trả `COMPETITION_NOT_VERIFIED`, đơn còn chờ và suất chưa lấp. |
| Admin đổi tên hoặc URL và xác minh | ID cuộc thi giữ nguyên, dữ liệu mới hiển thị trên bài, đơn và danh mục. Sau đó có thể duyệt đơn. |
| Admin gộp trùng có xung đột rồi xác nhận đóng | Lần đầu trả `409`. Lần xác nhận chuyển đội hợp lệ, chỉ đóng tuyển của đội xung đột và giữ lịch sử. |
| Admin từ chối đề xuất vào lúc đang có đơn | Bài còn mở và đơn còn chờ đóng với đúng lý do. Trưởng đội và ứng viên liên quan thấy thông báo. Tài khoản thường gọi API admin nhận `403`. |
| Gửi lại lần đăng đầu với cùng key sau lỗi mạng | Cùng ID bài, một đội, một tư cách trưởng đội, một chat đội. |
| Đăng hoặc sửa đồng thời vào suất đăng cuối | Tổng suất mở cộng số thành viên luôn trong quy mô mục tiêu. Yêu cầu vượt trả `TEAM_CAPACITY_EXCEEDED`. |
| Nộp lại sau khi rút đơn | Nếu còn đủ điều kiện, tạo đơn `PENDING` mới, giữ đơn cũ ở `WITHDRAWN`. Đơn đang chờ hoặc đã bị từ chối vẫn trả `409 APPLICATION_EXISTS` khi nộp lại. |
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
npm run contracts:mvp:lint
npm run contracts:mvp:generate
```

Backend dùng method, path, operation ID, DTO và status code theo YAML. Mobile dùng `mvp-v1.d.ts` để bắt đầu với dữ liệu mô phỏng. Chạy `contracts:sync` để cập nhật cả bản kiểu MVP và bản kiểu từ NestJS sang mobile. Đối chiếu response thực tế sau khi hiện thực từng endpoint.
