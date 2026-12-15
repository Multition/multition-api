/**
 * Khóa chống trùng cho `competition.normalized_official_url`.
 *
 * Theo MVP-CONTRACT: chuẩn hóa host, bỏ cổng mặc định và fragment, giữ nguyên path và query.
 * Bộ phân tích URL WHATWG đã hạ chữ thường cho host, chuyển IDN sang punycode và bỏ cổng 443.
 * Partial unique index trong DB chỉ so sánh chuỗi, nên mọi chỗ ghi cuộc thi
 * (seed, đề xuất khi đăng bài, admin sửa URL) phải gọi đúng hàm này.
 */
export function normalizeOfficialUrl(input: string): string {
  const url = new URL(input.trim());
  if (url.protocol !== 'https:') {
    throw new TypeError('Official competition URL must use https');
  }
  if (url.username || url.password) {
    throw new TypeError('Official competition URL must not contain credentials');
  }
  url.hash = '';
  if (url.hostname.endsWith('.')) {
    url.hostname = url.hostname.slice(0, -1);
  }
  return url.href;
}
