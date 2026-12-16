import { Transform } from 'class-transformer';
import { IsBoolean } from 'class-validator';

import { PageQuery } from '../messaging/dto.js';

/** Query string chỉ nhận đúng `true`/`false`; giá trị khác giữ nguyên để `@IsBoolean` trả 422. */
const parseBoolean = ({ value }: { value: unknown }) => (value === 'true' ? true : value === 'false' ? false : value);

export class ListNotificationsQuery extends PageQuery {
  @Transform(parseBoolean)
  @IsBoolean()
  unreadOnly: boolean = false;
}
