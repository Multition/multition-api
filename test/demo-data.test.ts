import { describe, expect, it } from 'vitest';

import { demoNotifications } from '../prisma/demo-data.js';

describe('demo notifications', () => {
  it('state readAt for every row so reseeding restores unread notifications', () => {
    // `upsert({ update: row })` bỏ qua khóa vắng mặt: thiếu `readAt` thì một lần PATCH thử trên DB dev
    // giữ thông báo ở trạng thái đã đọc sau khi seed lại, và các test đếm thông báo chưa đọc sẽ sai.
    const missing = demoNotifications.filter((row) => !('readAt' in row)).map((row) => row.id);
    expect(missing).toEqual([]);
  });
});
