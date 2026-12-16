/**
 * Dữ liệu demo cho luồng khám phá: Home → chi tiết cuộc thi → bài tuyển.
 *
 * ID cố định để mobile, API test và tài liệu dùng chung. Không đổi ID đã công bố;
 * thêm bản ghi mới với số thứ tự tiếp theo. Bảng ID và kịch bản: prisma/SEED.md.
 *
 * Mẫu ID: `<loại>-0000-4000-8000-<số thứ tự 12 chữ số>` (UUID v4 hợp lệ).
 *   a1 hồ sơ · c1 cuộc thi · d1 đội · d2 membership · b1 bài tuyển · e1 đơn · f1 minh chứng · cf CV
 *
 * Thời hạn, quy mô đội và mô tả của cuộc thi thật là giá trị demo. Đối chiếu nguồn chính thức
 * trước khi demo công khai. Cuộc thi đề xuất dùng domain example.org (RFC 2606).
 */
import type { Prisma } from '../src/generated/prisma/client.js';
import { normalizeOfficialUrl } from '../src/lib/competition-url.js';

const id = (prefix: string, n: number) => `${prefix}000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = (iso: string) => new Date(iso);

export const DEMO_IDS = {
  users: {
    an: id('a1', 1),
    binh: id('a1', 2),
    chi: id('a1', 3),
    dung: id('a1', 4),
    giang: id('a1', 5),
    ha: id('a1', 6),
    khanh: id('a1', 7),
    linh: id('a1', 8),
    minh: id('a1', 9),
    ngoc: id('a1', 10),
    phuong: id('a1', 11),
    son: id('a1', 12),
    dat: id('a1', 13),
  },
  competitions: {
    icpc: id('c1', 1),
    imagineCup: id('c1', 2),
    hultPrize: id('c1', 3),
    spaceApps: id('c1', 4),
    /** PENDING_VERIFICATION: tra qua endpoint danh mục trả 404, bài vẫn lên Search. */
    pendingGreenIdeas: id('c1', 5),
    /** REJECTED: bài và đơn đã đóng với COMPETITION_REJECTED. */
    rejectedWinterJam: id('c1', 6),
    /** MERGED vào ICPC, cùng URL chuẩn hóa với ICPC. */
    mergedIcpcDuplicate: id('c1', 7),
  },
  teams: {
    nova: id('d1', 1),
    orbit: id('d1', 2),
    laXanh: id('d1', 3),
    saoMai: id('d1', 4),
    bitwise: id('d1', 5),
    gieo: id('d1', 6),
    domDom: id('d1', 7),
  },
  memberships: {
    novaBinhCaptain: id('d2', 1),
    novaChi: id('d2', 2),
    novaDung: id('d2', 3),
    orbitHaCaptain: id('d2', 4),
    laXanhKhanhCaptain: id('d2', 5),
    saoMaiMinhCaptain: id('d2', 6),
    bitwiseNgocCaptain: id('d2', 7),
    bitwiseDatEnded: id('d2', 8),
    gieoPhuongCaptain: id('d2', 9),
    domDomSonCaptain: id('d2', 10),
  },
  posts: {
    novaBackendFilled: id('b1', 1),
    novaMobileOpen: id('b1', 2),
    orbitDesignerOpen: id('b1', 3),
    laXanhDesignOpen: id('b1', 4),
    saoMaiWebClosed: id('b1', 5),
    bitwiseAlgoFilled: id('b1', 6),
    bitwiseCppOpen: id('b1', 7),
    gieoFinanceOpen: id('b1', 8),
    /** Lưu OPEN nhưng closesAt đã qua: trạng thái hiệu lực EXPIRED. */
    domDomDataExpired: id('b1', 9),
  },
  applications: {
    chiToNovaBackendAccepted: id('e1', 1),
    dungToNovaBackendAccepted: id('e1', 2),
    datToNovaBackendRejected: id('e1', 3),
    anToNovaMobilePending: id('e1', 4),
    giangToNovaMobilePending: id('e1', 5),
    anToOrbitPending: id('e1', 6),
    linhToLaXanhPending: id('e1', 7),
    giangToSaoMaiClosed: id('e1', 8),
    datToBitwiseAccepted: id('e1', 9),
    anToGieoWithdrawn: id('e1', 10),
    datToDomDomPending: id('e1', 11),
  },
  cvs: {
    anCurrent: id('cf', 1),
    anRetired: id('cf', 2),
    chiCurrent: id('cf', 3),
  },
  evidence: {
    anGithub: id('f1', 1),
    anProject: id('f1', 2),
    binhPortfolio: id('f1', 3),
    ngocAchievement: id('f1', 4),
  },
  /** Chat đội: một hội thoại cho mỗi đội (ca…001–007). Chat 1–1 bắt đầu từ ca…011. */
  conversations: {
    novaTeam: id('ca', 1),
    orbitTeam: id('ca', 2),
    laXanhTeam: id('ca', 3),
    saoMaiTeam: id('ca', 4),
    bitwiseTeam: id('ca', 5),
    gieoTeam: id('ca', 6),
    domDomTeam: id('ca', 7),
    linhBinhDirect: id('ca', 11),
  },
  chatRequests: {
    /** Đang chờ, kèm bài Orbit làm ngữ cảnh. */
    haToAnPending: id('cb', 1),
    /** Đã chấp nhận: mở chat 1–1 linhBinhDirect, lời mở đầu được chép một lần. */
    linhToBinhAccepted: id('cb', 2),
    /** IGNORE: Sơn được gửi lại Giang sau 24 giờ từ decidedAt. */
    sonToGiangIgnored: id('cb', 3),
    /** BLOCK: chặn yêu cầu mới giữa Minh và Phương theo cả hai chiều. */
    minhToPhuongBlocked: id('cb', 4),
  },
  messages: {
    novaBinhKickoff: id('cc', 1),
    novaChiBackend: id('cc', 2),
    novaDungData: id('cc', 3),
    /** Đạt gửi trước khi rời Bitwise: tin vẫn còn, Đạt không còn quyền đọc. */
    bitwiseDatLeaving: id('cc', 4),
    bitwiseNgocThanks: id('cc', 5),
    /** Bản sao lời mở đầu của linhToBinhAccepted. */
    linhBinhOpening: id('cc', 6),
    linhBinhReply: id('cc', 7),
  },
  notifications: {
    binhAnSubmitted: id('ce', 1),
    binhGiangSubmitted: id('ce', 2),
    chiAccepted: id('ce', 3),
    datRejected: id('ce', 4),
    giangClosed: id('ce', 5),
    phuongAnWithdrew: id('ce', 6),
    minhCompetitionRejected: id('ce', 7),
    anChatRequest: id('ce', 8),
    binhChatRequest: id('ce', 9),
    linhChatAccepted: id('ce', 10),
    linhMessage: id('ce', 11),
    binhNovaMessage: id('ce', 12),
    dungNovaMessage: id('ce', 13),
    giangChatRequest: id('ce', 14),
    phuongChatRequest: id('ce', 15),
  },
} as const;

const U = DEMO_IDS.users;
const C = DEMO_IDS.competitions;
const T = DEMO_IDS.teams;
const M = DEMO_IDS.memberships;
const P = DEMO_IDS.posts;
const A = DEMO_IDS.applications;
const CV = DEMO_IDS.cvs;
const EV = DEMO_IDS.evidence;

type Availability = Pick<Prisma.UserProfileUncheckedCreateInput, 'availabilityMode' | 'minHoursPerWeek' | 'maxHoursPerWeek'>;
const noAvailability: Availability = { availabilityMode: null, minHoursPerWeek: null, maxHoursPerWeek: null };

export interface DemoProfile {
  profile: Prisma.UserProfileUncheckedCreateInput;
  skills: string[];
  interests: Prisma.ProfileInterestUncheckedCreateInput['category'][];
}

const profile = (
  userId: string,
  displayName: string,
  rest: Partial<Omit<Prisma.UserProfileUncheckedCreateInput, 'userId' | 'displayName'>>,
  skills: string[],
  interests: DemoProfile['interests'],
): DemoProfile => ({
  profile: {
    userId,
    displayName,
    avatarUrl: null,
    school: null,
    bio: null,
    desiredRole: null,
    ...noAvailability,
    goal: null,
    createdAt: at('2026-10-20T02:00:00Z'),
    updatedAt: at('2026-10-20T02:00:00Z'),
    ...rest,
  },
  skills,
  interests,
});

export const demoProfiles: DemoProfile[] = [
  profile(
    U.an,
    'Nguyễn Minh An',
    {
      school: 'Trường Đại học Bách khoa - ĐHQG-HCM',
      bio: 'Sinh viên năm ba, thích làm ứng dụng di động phục vụ cộng đồng.',
      desiredRole: 'Mobile developer',
      availabilityMode: 'HYBRID',
      minHoursPerWeek: 8,
      maxHoursPerWeek: 12,
      goal: 'Vào vòng chung kết và hoàn thiện sản phẩm thật.',
    },
    ['React Native', 'TypeScript', 'Figma'],
    ['TECHNOLOGY', 'DESIGN'],
  ),
  profile(
    U.binh,
    'Lê Thanh Bình',
    {
      school: 'Trường Đại học Bách khoa - ĐHQG-HCM',
      desiredRole: 'Team lead',
      availabilityMode: 'IN_PERSON',
      minHoursPerWeek: 10,
      maxHoursPerWeek: 15,
    },
    ['Node.js', 'PostgreSQL', 'Product management'],
    ['TECHNOLOGY', 'BUSINESS'],
  ),
  profile(U.chi, 'Phạm Bảo Chi', { desiredRole: 'Backend developer' }, ['NestJS', 'Docker'], ['TECHNOLOGY']),
  profile(U.dung, 'Hoàng Đức Dũng', { desiredRole: 'Backend developer' }, ['Go', 'Redis'], ['TECHNOLOGY']),
  profile(
    U.giang,
    'Vũ Thu Giang',
    { desiredRole: 'Mobile developer', availabilityMode: 'ONLINE', minHoursPerWeek: 5, maxHoursPerWeek: 10 },
    ['Flutter', 'Kotlin'],
    ['TECHNOLOGY'],
  ),
  profile(U.ha, 'Đặng Ngọc Hà', { desiredRole: 'Product designer' }, ['UX research'], ['DESIGN']),
  profile(U.khanh, 'Bùi Gia Khánh', { school: 'Trường Đại học Kinh tế TP.HCM' }, ['Pitching'], ['ENVIRONMENT']),
  profile(U.linh, 'Đỗ Mai Linh', { desiredRole: 'Graphic designer' }, ['Illustrator', 'Branding'], ['DESIGN']),
  profile(U.minh, 'Ngô Quang Minh', {}, ['JavaScript'], []),
  profile(U.ngoc, 'Trịnh Bảo Ngọc', { desiredRole: 'Competitive programmer' }, ['C++', 'Thuật toán'], ['TECHNOLOGY']),
  profile(U.phuong, 'Lý Hoài Phương', { desiredRole: 'Business analyst' }, ['Financial modeling'], ['BUSINESS', 'FINANCE']),
  profile(U.son, 'Châu Văn Sơn', { desiredRole: 'Data scientist' }, ['Python', 'Remote sensing'], ['ENVIRONMENT', 'TECHNOLOGY']),
  profile(U.dat, 'Mạc Tiến Đạt', { desiredRole: 'Data analyst' }, ['Python', 'SQL'], ['TECHNOLOGY']),
];

export const demoEvidence: Prisma.ProfileEvidenceUncheckedCreateInput[] = [
  { id: EV.anGithub, userId: U.an, kind: 'GITHUB', label: 'GitHub', description: null, url: 'https://example.org/an', position: 0 },
  {
    id: EV.anProject,
    userId: U.an,
    kind: 'PROJECT',
    label: 'Ứng dụng đặt lịch phòng lab',
    description: 'React Native + Supabase, 300 người dùng nội bộ.',
    url: 'https://example.org/projects/lab-booking',
    position: 1,
  },
  { id: EV.binhPortfolio, userId: U.binh, kind: 'PORTFOLIO', label: 'Portfolio', description: null, url: 'https://example.org/binh', position: 0 },
  {
    id: EV.ngocAchievement,
    userId: U.ngoc,
    kind: 'ACHIEVEMENT',
    label: 'Giải Ba Olympic Tin học Sinh viên',
    description: null,
    url: 'https://example.org/awards/ngoc',
    position: 0,
  },
];

/** objectKey trỏ tới R2 private. Tệp demo chưa tồn tại trên bucket; link tải sẽ lỗi cho tới khi upload. */
export const demoCvs: Prisma.CvDocumentUncheckedCreateInput[] = [
  {
    id: CV.anRetired,
    userId: U.an,
    objectKey: `cv/${U.an}/${CV.anRetired}.pdf`,
    fileName: 'NguyenMinhAn_CV_2025.pdf',
    sizeBytes: 182_311,
    uploadedAt: at('2026-10-21T03:00:00Z'),
    retiredAt: at('2026-11-10T03:00:00Z'),
  },
  {
    id: CV.anCurrent,
    userId: U.an,
    objectKey: `cv/${U.an}/${CV.anCurrent}.pdf`,
    fileName: 'NguyenMinhAn_CV.pdf',
    sizeBytes: 204_800,
    uploadedAt: at('2026-11-10T03:00:00Z'),
    retiredAt: null,
  },
  {
    id: CV.chiCurrent,
    userId: U.chi,
    objectKey: `cv/${U.chi}/${CV.chiCurrent}.pdf`,
    fileName: 'PhamBaoChi_CV.pdf',
    sizeBytes: 150_000,
    uploadedAt: at('2026-10-25T03:00:00Z'),
    retiredAt: null,
  },
];

const competition = (
  data: Omit<Prisma.CompetitionUncheckedCreateInput, 'normalizedOfficialUrl'>,
): Prisma.CompetitionUncheckedCreateInput => ({
  ...data,
  normalizedOfficialUrl: normalizeOfficialUrl(data.officialUrl),
});

/** Thứ tự có ý nghĩa: đích của MERGED phải đứng trước nguồn. */
export const demoCompetitions: Prisma.CompetitionUncheckedCreateInput[] = [
  competition({
    id: C.icpc,
    title: 'ICPC - International Collegiate Programming Contest',
    organizerName: 'ICPC Foundation',
    category: 'TECHNOLOGY',
    description: 'Cuộc thi lập trình thuật toán theo đội ba sinh viên, gồm các vòng khu vực và vòng chung kết thế giới.',
    coverImageUrl: null,
    locationLabel: 'Toàn cầu · vòng khu vực châu Á',
    mode: 'IN_PERSON',
    registrationDeadlineAt: at('2027-09-30T16:59:59Z'),
    officialUrl: 'https://icpc.global/',
    minTeamSize: 3,
    maxTeamSize: 3,
    featured: true,
    verificationStatus: 'VERIFIED',
    createdAt: at('2026-10-01T00:00:00Z'),
    updatedAt: at('2026-10-01T00:00:00Z'),
  }),
  competition({
    id: C.imagineCup,
    title: 'Imagine Cup',
    organizerName: 'Microsoft',
    category: 'TECHNOLOGY',
    description: 'Cuộc thi khởi nghiệp công nghệ dành cho sinh viên, xây dựng sản phẩm dùng AI và điện toán đám mây.',
    coverImageUrl: null,
    locationLabel: 'Trực tuyến · toàn cầu',
    mode: 'ONLINE',
    registrationDeadlineAt: at('2027-01-31T16:59:59Z'),
    officialUrl: 'https://imaginecup.microsoft.com/',
    minTeamSize: 1,
    maxTeamSize: 4,
    featured: true,
    verificationStatus: 'VERIFIED',
    createdAt: at('2026-10-01T00:00:01Z'),
    updatedAt: at('2026-10-01T00:00:01Z'),
  }),
  competition({
    id: C.hultPrize,
    title: 'Hult Prize',
    organizerName: 'Hult Prize Foundation',
    category: 'BUSINESS',
    description: 'Cuộc thi khởi nghiệp xã hội cho sinh viên với vòng trường, vòng khu vực và chung kết toàn cầu.',
    coverImageUrl: null,
    locationLabel: 'Toàn cầu · vòng trường tại Việt Nam',
    mode: 'HYBRID',
    registrationDeadlineAt: at('2027-02-15T16:59:59Z'),
    officialUrl: 'https://www.hultprize.org/',
    minTeamSize: 3,
    maxTeamSize: 4,
    featured: true,
    verificationStatus: 'VERIFIED',
    createdAt: at('2026-10-01T00:00:02Z'),
    updatedAt: at('2026-10-01T00:00:02Z'),
  }),
  competition({
    id: C.spaceApps,
    title: 'NASA International Space Apps Challenge',
    organizerName: 'NASA',
    category: 'ENVIRONMENT',
    description: 'Hackathon dùng dữ liệu mở về Trái Đất và không gian, tổ chức đồng thời tại nhiều thành phố.',
    coverImageUrl: null,
    locationLabel: 'Nhiều thành phố · có điểm tổ chức tại Việt Nam',
    mode: 'HYBRID',
    registrationDeadlineAt: null,
    officialUrl: 'https://www.spaceappschallenge.org/',
    minTeamSize: 1,
    maxTeamSize: 6,
    featured: false,
    verificationStatus: 'VERIFIED',
    createdAt: at('2026-10-01T00:00:03Z'),
    updatedAt: at('2026-10-01T00:00:03Z'),
  }),
  competition({
    id: C.pendingGreenIdeas,
    title: 'Cuộc thi Ý tưởng Xanh Sinh viên 2027',
    organizerName: 'CLB Môi trường Sinh viên',
    category: 'ENVIRONMENT',
    officialUrl: 'https://example.org/y-tuong-xanh-2027',
    verificationStatus: 'PENDING_VERIFICATION',
    createdAt: at('2026-12-01T08:00:00Z'),
    updatedAt: at('2026-12-01T08:00:00Z'),
  }),
  competition({
    id: C.rejectedWinterJam,
    title: 'Winter Code Jam 2027',
    organizerName: 'Nhóm tự tổ chức',
    category: 'TECHNOLOGY',
    officialUrl: 'https://example.org/winter-code-jam',
    verificationStatus: 'REJECTED',
    reviewReason: 'Link không phải trang chính thức của ban tổ chức.',
    createdAt: at('2026-11-15T08:00:00Z'),
    updatedAt: at('2026-11-20T08:00:00Z'),
  }),
  competition({
    id: C.mergedIcpcDuplicate,
    title: 'ICPC Vietnam 2027',
    organizerName: 'ICPC',
    category: 'TECHNOLOGY',
    officialUrl: 'https://ICPC.global/#vietnam',
    verificationStatus: 'MERGED',
    mergedIntoCompetitionId: C.icpc,
    createdAt: at('2026-11-02T08:00:00Z'),
    updatedAt: at('2026-11-03T08:00:00Z'),
  }),
];

export const demoTeams: Prisma.TeamUncheckedCreateInput[] = [
  { id: T.nova, competitionId: C.imagineCup, name: 'Nova', targetTeamSize: 4, createdAt: at('2026-11-01T02:00:00Z') },
  { id: T.orbit, competitionId: C.imagineCup, name: 'Orbit', targetTeamSize: 3, createdAt: at('2026-11-12T02:00:00Z') },
  { id: T.laXanh, competitionId: C.pendingGreenIdeas, name: 'Lá Xanh', targetTeamSize: 3, createdAt: at('2026-12-01T08:00:00Z') },
  { id: T.saoMai, competitionId: C.rejectedWinterJam, name: 'Sao Mai', targetTeamSize: 3, createdAt: at('2026-11-15T08:00:00Z') },
  { id: T.bitwise, competitionId: C.icpc, name: 'Bitwise', targetTeamSize: 3, createdAt: at('2026-10-15T02:00:00Z') },
  { id: T.gieo, competitionId: C.hultPrize, name: 'Gieo', targetTeamSize: 4, createdAt: at('2026-11-20T02:00:00Z') },
  { id: T.domDom, competitionId: C.spaceApps, name: 'Đom Đóm', targetTeamSize: 4, createdAt: at('2026-11-05T02:00:00Z') },
];

export interface DemoPost {
  post: Prisma.RecruitmentPostUncheckedCreateInput;
  requiredSkills: string[];
}

const post = (data: Prisma.RecruitmentPostUncheckedCreateInput, requiredSkills: string[]): DemoPost => ({
  post: { updatedAt: data.createdAt, ...data },
  requiredSkills,
});

export const demoPosts: DemoPost[] = [
  post(
    {
      id: P.novaBackendFilled,
      teamId: T.nova,
      role: 'Backend developer',
      slotsTotal: 2,
      slotsFilled: 2,
      description: 'Xây API và cơ sở dữ liệu cho ứng dụng hỗ trợ học nhóm.',
      commitmentMode: 'HYBRID',
      minHoursPerWeek: 8,
      maxHoursPerWeek: 12,
      goal: null,
      closesAt: at('2026-11-20T16:59:59Z'),
      status: 'FILLED',
      createdAt: at('2026-11-01T02:00:00Z'),
      updatedAt: at('2026-11-06T02:00:00Z'),
    },
    ['Node.js', 'PostgreSQL'],
  ),
  post(
    {
      id: P.novaMobileOpen,
      teamId: T.nova,
      role: 'Mobile developer',
      slotsTotal: 1,
      description: 'Phát triển app Android bằng React Native, phối hợp với backend để demo trước vòng sơ khảo.',
      commitmentMode: 'HYBRID',
      minHoursPerWeek: 8,
      maxHoursPerWeek: 12,
      goal: 'Vào top 10 vòng khu vực.',
      closesAt: at('2027-02-28T16:59:59Z'),
      status: 'OPEN',
      createdAt: at('2026-12-02T02:00:00Z'),
    },
    ['React Native', 'TypeScript'],
  ),
  post(
    {
      id: P.orbitDesignerOpen,
      teamId: T.orbit,
      role: 'UI/UX designer',
      slotsTotal: 2,
      description: 'Thiết kế luồng onboarding và prototype Figma cho trợ lý học tập.',
      commitmentMode: 'ONLINE',
      minHoursPerWeek: 4,
      maxHoursPerWeek: 8,
      closesAt: at('2027-02-15T16:59:59Z'),
      status: 'OPEN',
      createdAt: at('2026-12-03T02:00:00Z'),
    },
    ['Figma', 'UX research'],
  ),
  post(
    {
      id: P.laXanhDesignOpen,
      teamId: T.laXanh,
      role: 'Thiết kế đồ họa',
      slotsTotal: 2,
      description: 'Thiết kế poster và bộ nhận diện cho dự án phân loại rác tại ký túc xá.',
      commitmentMode: 'IN_PERSON',
      minHoursPerWeek: 3,
      maxHoursPerWeek: 6,
      closesAt: at('2027-01-31T16:59:59Z'),
      status: 'OPEN',
      createdAt: at('2026-12-01T08:00:00Z'),
    },
    ['Illustrator', 'Branding'],
  ),
  post(
    {
      id: P.saoMaiWebClosed,
      teamId: T.saoMai,
      role: 'Lập trình viên web',
      slotsTotal: 1,
      description: 'Làm trang giới thiệu và bảng điều khiển cho dự án hackathon.',
      commitmentMode: 'ONLINE',
      minHoursPerWeek: 5,
      maxHoursPerWeek: 10,
      closesAt: at('2027-01-10T16:59:59Z'),
      status: 'CLOSED',
      moderationClosedReason: 'COMPETITION_REJECTED',
      createdAt: at('2026-11-15T08:00:00Z'),
      updatedAt: at('2026-11-20T08:00:00Z'),
    },
    ['JavaScript'],
  ),
  post(
    {
      id: P.bitwiseAlgoFilled,
      teamId: T.bitwise,
      role: 'Giải thuật',
      slotsTotal: 1,
      slotsFilled: 1,
      description: 'Tìm thành viên luyện đề đồ thị và quy hoạch động.',
      commitmentMode: 'IN_PERSON',
      minHoursPerWeek: 6,
      maxHoursPerWeek: 10,
      closesAt: at('2026-11-01T16:59:59Z'),
      status: 'FILLED',
      createdAt: at('2026-10-15T02:00:00Z'),
      updatedAt: at('2026-10-20T02:00:00Z'),
    },
    ['C++'],
  ),
  post(
    {
      id: P.bitwiseCppOpen,
      teamId: T.bitwise,
      role: 'Lập trình thi đấu C++',
      slotsTotal: 2,
      description: 'Cần hai bạn luyện thi đều đặn ba buổi mỗi tuần tại thư viện.',
      commitmentMode: 'IN_PERSON',
      minHoursPerWeek: 9,
      maxHoursPerWeek: 12,
      goal: 'Đạt suất dự vòng khu vực châu Á.',
      closesAt: at('2027-03-15T16:59:59Z'),
      status: 'OPEN',
      createdAt: at('2026-12-05T02:00:00Z'),
    },
    ['C++', 'Thuật toán'],
  ),
  post(
    {
      id: P.gieoFinanceOpen,
      teamId: T.gieo,
      role: 'Phân tích tài chính',
      slotsTotal: 2,
      description: 'Xây mô hình doanh thu và kế hoạch tài chính cho dự án nông nghiệp tuần hoàn.',
      commitmentMode: 'HYBRID',
      minHoursPerWeek: 5,
      maxHoursPerWeek: 8,
      closesAt: at('2027-01-20T16:59:59Z'),
      status: 'OPEN',
      createdAt: at('2026-11-20T02:00:00Z'),
    },
    ['Financial modeling', 'Excel'],
  ),
  post(
    {
      id: P.domDomDataExpired,
      teamId: T.domDom,
      role: 'Phân tích dữ liệu vệ tinh',
      slotsTotal: 1,
      description: 'Xử lý ảnh vệ tinh để theo dõi ngập lụt đô thị.',
      commitmentMode: 'ONLINE',
      minHoursPerWeek: 4,
      maxHoursPerWeek: 6,
      closesAt: at('2026-12-01T16:59:59Z'),
      status: 'OPEN',
      createdAt: at('2026-11-05T02:00:00Z'),
    },
    ['Python', 'Remote sensing'],
  ),
];

export const demoApplications: Prisma.ApplicationUncheckedCreateInput[] = [
  {
    id: A.chiToNovaBackendAccepted,
    postId: P.novaBackendFilled,
    applicantId: U.chi,
    cvId: CV.chiCurrent,
    message: 'Mình đã làm NestJS hai dự án môn học.',
    status: 'ACCEPTED',
    createdAt: at('2026-11-02T02:00:00Z'),
    resolvedAt: at('2026-11-04T02:00:00Z'),
  },
  {
    id: A.dungToNovaBackendAccepted,
    postId: P.novaBackendFilled,
    applicantId: U.dung,
    message: null,
    status: 'ACCEPTED',
    createdAt: at('2026-11-02T05:00:00Z'),
    resolvedAt: at('2026-11-06T02:00:00Z'),
  },
  {
    id: A.datToNovaBackendRejected,
    postId: P.novaBackendFilled,
    applicantId: U.dat,
    message: 'Mình muốn thử sức với backend.',
    status: 'REJECTED',
    createdAt: at('2026-11-03T02:00:00Z'),
    resolvedAt: at('2026-11-05T02:00:00Z'),
  },
  {
    id: A.anToNovaMobilePending,
    postId: P.novaMobileOpen,
    applicantId: U.an,
    cvId: CV.anCurrent,
    message: 'Mình đã có app React Native trên Google Play, rảnh tối các ngày trong tuần.',
    status: 'PENDING',
    createdAt: at('2026-12-04T02:00:00Z'),
  },
  {
    id: A.giangToNovaMobilePending,
    postId: P.novaMobileOpen,
    applicantId: U.giang,
    message: null,
    status: 'PENDING',
    createdAt: at('2026-12-05T02:00:00Z'),
  },
  {
    id: A.anToOrbitPending,
    postId: P.orbitDesignerOpen,
    applicantId: U.an,
    message: 'Mình làm được cả Figma lẫn code.',
    status: 'PENDING',
    createdAt: at('2026-12-06T02:00:00Z'),
  },
  {
    id: A.linhToLaXanhPending,
    postId: P.laXanhDesignOpen,
    applicantId: U.linh,
    message: 'Mình có portfolio branding cho hai CLB.',
    status: 'PENDING',
    createdAt: at('2026-12-02T02:00:00Z'),
  },
  {
    id: A.giangToSaoMaiClosed,
    postId: P.saoMaiWebClosed,
    applicantId: U.giang,
    message: null,
    status: 'CLOSED',
    closedReason: 'COMPETITION_REJECTED',
    createdAt: at('2026-11-16T02:00:00Z'),
    resolvedAt: at('2026-11-20T08:00:00Z'),
  },
  {
    id: A.datToBitwiseAccepted,
    postId: P.bitwiseAlgoFilled,
    applicantId: U.dat,
    message: null,
    status: 'ACCEPTED',
    createdAt: at('2026-10-16T02:00:00Z'),
    resolvedAt: at('2026-10-20T02:00:00Z'),
  },
  {
    id: A.anToGieoWithdrawn,
    postId: P.gieoFinanceOpen,
    applicantId: U.an,
    message: null,
    status: 'WITHDRAWN',
    createdAt: at('2026-11-21T02:00:00Z'),
    resolvedAt: at('2026-11-22T02:00:00Z'),
  },
  {
    id: A.datToDomDomPending,
    postId: P.domDomDataExpired,
    applicantId: U.dat,
    message: 'Mình đã dùng Google Earth Engine.',
    status: 'PENDING',
    createdAt: at('2026-11-20T02:00:00Z'),
  },
];

export const demoMemberships: Prisma.TeamMembershipUncheckedCreateInput[] = [
  { id: M.novaBinhCaptain, teamId: T.nova, competitionId: C.imagineCup, userId: U.binh, role: 'CAPTAIN', joinedAt: at('2026-11-01T02:00:00Z') },
  {
    id: M.novaChi,
    teamId: T.nova,
    competitionId: C.imagineCup,
    userId: U.chi,
    role: 'MEMBER',
    applicationId: A.chiToNovaBackendAccepted,
    joinedAt: at('2026-11-04T02:00:00Z'),
  },
  {
    id: M.novaDung,
    teamId: T.nova,
    competitionId: C.imagineCup,
    userId: U.dung,
    role: 'MEMBER',
    applicationId: A.dungToNovaBackendAccepted,
    joinedAt: at('2026-11-06T02:00:00Z'),
  },
  { id: M.orbitHaCaptain, teamId: T.orbit, competitionId: C.imagineCup, userId: U.ha, role: 'CAPTAIN', joinedAt: at('2026-11-12T02:00:00Z') },
  {
    id: M.laXanhKhanhCaptain,
    teamId: T.laXanh,
    competitionId: C.pendingGreenIdeas,
    userId: U.khanh,
    role: 'CAPTAIN',
    joinedAt: at('2026-12-01T08:00:00Z'),
  },
  {
    id: M.saoMaiMinhCaptain,
    teamId: T.saoMai,
    competitionId: C.rejectedWinterJam,
    userId: U.minh,
    role: 'CAPTAIN',
    joinedAt: at('2026-11-15T08:00:00Z'),
  },
  { id: M.bitwiseNgocCaptain, teamId: T.bitwise, competitionId: C.icpc, userId: U.ngoc, role: 'CAPTAIN', joinedAt: at('2026-10-15T02:00:00Z') },
  {
    id: M.bitwiseDatEnded,
    teamId: T.bitwise,
    competitionId: C.icpc,
    userId: U.dat,
    role: 'MEMBER',
    applicationId: A.datToBitwiseAccepted,
    joinedAt: at('2026-10-20T02:00:00Z'),
    endedAt: at('2026-12-01T02:00:00Z'),
  },
  { id: M.gieoPhuongCaptain, teamId: T.gieo, competitionId: C.hultPrize, userId: U.phuong, role: 'CAPTAIN', joinedAt: at('2026-11-20T02:00:00Z') },
  { id: M.domDomSonCaptain, teamId: T.domDom, competitionId: C.spaceApps, userId: U.son, role: 'CAPTAIN', joinedAt: at('2026-11-05T02:00:00Z') },
];

// ───────────── Chat và thông báo ─────────────

const CONV = DEMO_IDS.conversations;
const CR = DEMO_IDS.chatRequests;
const MSG = DEMO_IDS.messages;
const N = DEMO_IDS.notifications;

const linhOpening = 'Chào anh Bình, em muốn hỏi kinh nghiệm chuẩn bị Imagine Cup cho đội mới.';

export const demoChatRequests: Prisma.ChatRequestUncheckedCreateInput[] = [
  {
    id: CR.haToAnPending,
    senderId: U.ha,
    recipientId: U.an,
    recruitmentPostId: P.orbitDesignerOpen,
    openingText: 'Chào An, Orbit đang tìm UI/UX designer. Bạn có muốn trao đổi thêm không?',
    createdAt: at('2026-12-12T03:00:00Z'),
  },
  {
    id: CR.linhToBinhAccepted,
    senderId: U.linh,
    recipientId: U.binh,
    openingText: linhOpening,
    decision: 'ACCEPT',
    createdAt: at('2026-12-09T08:00:00Z'),
    decidedAt: at('2026-12-10T02:00:00Z'),
  },
  {
    id: CR.sonToGiangIgnored,
    senderId: U.son,
    recipientId: U.giang,
    recruitmentPostId: P.domDomDataExpired,
    openingText: 'Chào Giang, Đom Đóm cần người phân tích dữ liệu vệ tinh.',
    decision: 'IGNORE',
    createdAt: at('2026-11-25T02:00:00Z'),
    decidedAt: at('2026-11-26T02:00:00Z'),
  },
  {
    id: CR.minhToPhuongBlocked,
    senderId: U.minh,
    recipientId: U.phuong,
    openingText: 'Chào Phương, mình muốn mời bạn sang Sao Mai.',
    decision: 'BLOCK',
    createdAt: at('2026-11-23T02:00:00Z'),
    decidedAt: at('2026-11-23T05:00:00Z'),
  },
];

/** Chat đội tạo cùng lúc với đội; chat 1–1 tạo khi yêu cầu được chấp nhận. */
const teamConversationIds: Record<string, string> = {
  [T.nova]: CONV.novaTeam,
  [T.orbit]: CONV.orbitTeam,
  [T.laXanh]: CONV.laXanhTeam,
  [T.saoMai]: CONV.saoMaiTeam,
  [T.bitwise]: CONV.bitwiseTeam,
  [T.gieo]: CONV.gieoTeam,
  [T.domDom]: CONV.domDomTeam,
};

export const demoTeamConversations = demoTeams.map((team) => {
  const conversationId = teamConversationIds[team.id!];
  if (!conversationId) throw new Error(`Demo team ${team.id} has no team conversation ID`);
  return { conversationId, teamId: team.id!, createdAt: team.createdAt as Date };
});

export const demoDirectConversations = [
  { conversationId: CONV.linhBinhDirect, requestId: CR.linhToBinhAccepted, createdAt: at('2026-12-10T02:00:00Z') },
];

export const demoMessages: Prisma.MessageUncheckedCreateInput[] = [
  {
    id: MSG.novaBinhKickoff,
    conversationId: CONV.novaTeam,
    senderId: U.binh,
    text: 'Chào cả nhóm! Hạn nộp vòng một là cuối tháng 1, tuần này mình chốt ý tưởng nhé.',
    createdAt: at('2026-11-07T02:00:00Z'),
  },
  {
    id: MSG.novaChiBackend,
    conversationId: CONV.novaTeam,
    senderId: U.chi,
    text: 'Mình nhận phần backend API.',
    createdAt: at('2026-11-07T02:05:00Z'),
  },
  {
    id: MSG.novaDungData,
    conversationId: CONV.novaTeam,
    senderId: U.dung,
    text: 'Mình làm phần dữ liệu và báo cáo.',
    createdAt: at('2026-11-07T02:10:00Z'),
  },
  {
    id: MSG.bitwiseDatLeaving,
    conversationId: CONV.bitwiseTeam,
    senderId: U.dat,
    text: 'Mình xin rời đội vì trùng lịch thi, xin lỗi cả nhóm.',
    createdAt: at('2026-11-30T10:00:00Z'),
  },
  {
    id: MSG.bitwiseNgocThanks,
    conversationId: CONV.bitwiseTeam,
    senderId: U.ngoc,
    text: 'Cảm ơn Đạt, chúc bạn thi tốt. Đội sẽ đăng bài tuyển thêm.',
    createdAt: at('2026-12-01T03:00:00Z'),
  },
  {
    id: MSG.linhBinhOpening,
    conversationId: CONV.linhBinhDirect,
    senderId: U.linh,
    text: linhOpening,
    openingRequestId: CR.linhToBinhAccepted,
    createdAt: at('2026-12-10T02:00:00Z'),
  },
  {
    id: MSG.linhBinhReply,
    conversationId: CONV.linhBinhDirect,
    senderId: U.binh,
    text: 'Chào Linh, anh sẵn sàng chia sẻ. Em gửi trước các câu hỏi nhé.',
    createdAt: at('2026-12-10T02:05:00Z'),
  },
];

const read = (iso: string) => ({ readAt: at(iso) });

/** Mọi dòng ghi `readAt` (mặc định null) để seed lại đặt thông báo chưa đọc về đúng trạng thái demo. */
export const demoNotifications: Prisma.NotificationUncheckedCreateInput[] = ([
  { id: N.binhAnSubmitted, recipientId: U.binh, actorId: U.an, type: 'APPLICATION_SUBMITTED', applicationId: A.anToNovaMobilePending, createdAt: at('2026-12-04T02:00:00Z') },
  { id: N.binhGiangSubmitted, recipientId: U.binh, actorId: U.giang, type: 'APPLICATION_SUBMITTED', applicationId: A.giangToNovaMobilePending, createdAt: at('2026-12-05T02:00:00Z'), ...read('2026-12-05T03:00:00Z') },
  { id: N.chiAccepted, recipientId: U.chi, actorId: U.binh, type: 'APPLICATION_ACCEPTED', applicationId: A.chiToNovaBackendAccepted, createdAt: at('2026-11-04T02:00:00Z'), ...read('2026-11-04T04:00:00Z') },
  { id: N.datRejected, recipientId: U.dat, actorId: U.binh, type: 'APPLICATION_REJECTED', applicationId: A.datToNovaBackendRejected, createdAt: at('2026-11-05T02:00:00Z'), ...read('2026-11-05T06:00:00Z') },
  /** Hệ thống đóng đơn khi cuộc thi bị từ chối: không có tác nhân. */
  { id: N.giangClosed, recipientId: U.giang, type: 'APPLICATION_CLOSED', applicationId: A.giangToSaoMaiClosed, createdAt: at('2026-11-20T08:00:00Z') },
  { id: N.phuongAnWithdrew, recipientId: U.phuong, actorId: U.an, type: 'APPLICATION_WITHDRAWN', applicationId: A.anToGieoWithdrawn, createdAt: at('2026-11-22T02:00:00Z') },
  /** Trỏ tới bài gần nhất của đội Sao Mai tại thời điểm từ chối. */
  { id: N.minhCompetitionRejected, recipientId: U.minh, type: 'COMPETITION_REJECTED', recruitmentPostId: P.saoMaiWebClosed, createdAt: at('2026-11-20T08:00:00Z') },
  { id: N.anChatRequest, recipientId: U.an, actorId: U.ha, type: 'CHAT_REQUEST_RECEIVED', chatRequestId: CR.haToAnPending, createdAt: at('2026-12-12T03:00:00Z') },
  { id: N.binhChatRequest, recipientId: U.binh, actorId: U.linh, type: 'CHAT_REQUEST_RECEIVED', chatRequestId: CR.linhToBinhAccepted, createdAt: at('2026-12-09T08:00:00Z'), ...read('2026-12-10T01:55:00Z') },
  { id: N.linhChatAccepted, recipientId: U.linh, actorId: U.binh, type: 'CHAT_REQUEST_ACCEPTED', chatRequestId: CR.linhToBinhAccepted, createdAt: at('2026-12-10T02:00:00Z'), ...read('2026-12-10T02:30:00Z') },
  { id: N.linhMessage, recipientId: U.linh, actorId: U.binh, type: 'MESSAGE_RECEIVED', messageId: MSG.linhBinhReply, createdAt: at('2026-12-10T02:05:00Z') },
  { id: N.binhNovaMessage, recipientId: U.binh, actorId: U.chi, type: 'MESSAGE_RECEIVED', messageId: MSG.novaChiBackend, createdAt: at('2026-11-07T02:05:00Z'), ...read('2026-11-07T02:06:00Z') },
  { id: N.dungNovaMessage, recipientId: U.dung, actorId: U.chi, type: 'MESSAGE_RECEIVED', messageId: MSG.novaChiBackend, createdAt: at('2026-11-07T02:05:00Z') },
  { id: N.giangChatRequest, recipientId: U.giang, actorId: U.son, type: 'CHAT_REQUEST_RECEIVED', chatRequestId: CR.sonToGiangIgnored, createdAt: at('2026-11-25T02:00:00Z'), ...read('2026-11-26T02:00:00Z') },
  { id: N.phuongChatRequest, recipientId: U.phuong, actorId: U.minh, type: 'CHAT_REQUEST_RECEIVED', chatRequestId: CR.minhToPhuongBlocked, createdAt: at('2026-11-23T02:00:00Z'), ...read('2026-11-23T05:00:00Z') },
] satisfies Prisma.NotificationUncheckedCreateInput[]).map((row) => ({ readAt: null, ...row }));
