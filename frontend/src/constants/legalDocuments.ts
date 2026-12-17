/**
 * 이용약관 and 개인정보처리방침 shown inside the app (2026-11-13): the signup
 * screen's 자세히 보기 opens one of them. Each document is the reviewed text
 * word for word (tables included), plus a short summary of its key points
 * that adds nothing the text does not say.
 *
 * `version` is what signup sends for the document (frontend/src/constants/
 * legal.ts → backend CURRENT_TERMS_VERSION / CURRENT_PRIVACY_VERSION). It is
 * the revision label of the published page, never shown as an effective date.
 * Changing a document's text means raising its version on both sides
 * (legalDocuments.test.ts pins each text to its version).
 *
 * The 2026-12-15.2 Meta update is a draft for operator and legal review.
 * Synchronize the approved text with the published page before release.
 */
import { PRIVACY_VERSION, TERMS_VERSION } from './legal.ts';
import { AD_MEASUREMENT_NOTICE, AD_MEASUREMENT_TRANSFER } from '../features/adMeasurement/consent.ts';

export type LegalBlock =
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; items: readonly string[] }
  /** Rendered as one card per row (every cell under its column name) so no cell is cut on a phone. */
  | { kind: 'table'; columns: readonly string[]; rows: readonly (readonly string[])[] }
  | { kind: 'link'; label: string; url: string };

export type LegalSection = { heading: string; blocks: readonly LegalBlock[] };

export type LegalDocumentKind = 'terms' | 'privacy';

export type LegalDocument = {
  kind: LegalDocumentKind;
  title: string;
  version: string;
  /** 핵심 내용 요약: shown first, before the full text. */
  summary: readonly string[];
  /** Text before the first section, if any. */
  intro?: string;
  sections: readonly LegalSection[];
};

export const ACCOUNT_DELETION_PAGE_URL = 'https://nanghwa.com/tradingclass/delete-account/';
const CONTACT = 'admin@nanghwa.com';

const p = (text: string): LegalBlock => ({ kind: 'paragraph', text });
const ol = (...items: string[]): LegalBlock => ({ kind: 'list', ordered: true, items });
const ul = (...items: string[]): LegalBlock => ({ kind: 'list', ordered: false, items });

export const TERMS_DOCUMENT: LegalDocument = {
  kind: 'terms',
  title: '이용약관',
  version: TERMS_VERSION,
  summary: [
    'Trading Class는 실제 자금이 아닌 가상자금으로 주식·선물 등 투자 활동을 연습하는 모의투자(시뮬레이션) 서비스입니다. 서비스 내 가상 현금과 가상 자산은 실제 금전이나 금융자산이 아니며, 현금으로 환전하거나 다른 이용자에게 이전할 수 없습니다. (제2조)',
    '실제 증권계좌 연결, 실제 증권·가상자산 주문 전송, 실제 자금 입출금, 개인별 투자자문을 제공하지 않습니다. 모의투자 성과는 실제 금융시장에서 같은 수익이나 결과를 보장하지 않습니다. (제2조)',
    '만 16세 이상만 이용할 수 있으며, 가입할 때 본인이 직접 확인합니다. (제3조)',
    '한 회원 계정 안에서 일반모드·경쟁모드 등 여러 가상 투자계정을 이용하는 것은 다중 계정 이용이 아닙니다. 다만 한 사람이 여러 회원 계정을 이용해 시즌 순위·등급·보상에 부당한 영향을 미치거나 부당한 이익을 얻는 행위는 금지됩니다. (제4조·제5조)',
    '앱이 아닌 외부 프로그램으로 API를 호출해 주문·가입·보상 수령 등을 자동화하는 행위와, 서비스의 시세·콘텐츠를 비정상적으로 대량 수집하거나 무단으로 재배포하는 행위를 금지합니다. 앱의 조건주문·손절·익절 기능, 회사가 공식적으로 제공하는 자동화 기능, 접근성 도구나 비밀번호 관리자 등 일반적인 보조도구의 정상 이용은 예외입니다. (제6조)',
    '금지된 행위 등 약관을 위반하면 위반의 내용·정도·반복성과 영향에 따라 경고, 일시 이용제한, 시즌 실격·순위 제외, 영구 이용제한 또는 중대한 경우 계정 삭제 등 이용이 제한될 수 있으며, 앱의 문의하기로 이의를 제기할 수 있습니다. (제7조)',
    '시스템 오류, 시세 데이터 오류, 부정행위 또는 명백한 정산 오류가 확인되면 필요한 범위에서 시즌 순위·등급·성과가 정정될 수 있습니다. (제8조)',
    '앱의 MY → 설정 → 회원탈퇴 또는 웹 계정 삭제 페이지에서 탈퇴할 수 있으며, 탈퇴한 계정과 기존 거래기록·투자계정은 복원되지 않습니다. (제10조)',
  ],
  sections: [
    {
      heading: '제1조 목적',
      blocks: [p('본 약관은 주식회사 낭화(이하 “회사”)가 제공하는 Trading Class 서비스의 이용조건과 회사 및 이용자의 권리·의무, 서비스 운영에 필요한 사항을 정하는 것을 목적으로 합니다.')],
    },
    {
      heading: '제2조 서비스의 성격',
      blocks: [ol(
        'Trading Class는 가상자금을 이용하여 주식·선물 등 투자 활동을 연습하는 시뮬레이션 서비스입니다.',
        '서비스는 실제 증권계좌 연결, 실제 증권·가상자산 주문 전송, 실제 자금 입출금 또는 개인별 투자자문을 제공하지 않습니다.',
        '서비스 내 가상 현금과 가상 자산은 실제 금전이나 금융자산이 아니며, 현금으로 환전하거나 다른 이용자에게 이전하거나 실제 상품·서비스의 결제수단으로 사용할 수 없습니다.',
        '모의투자 성과는 실제 금융시장에서 동일한 수익이나 결과를 보장하지 않습니다.',
      )],
    },
    {
      heading: '제3조 이용대상 및 가입',
      blocks: [ol(
        '서비스는 만 16세 이상 이용자를 대상으로 합니다.',
        '회원가입 시 이용자는 본인이 만 16세 이상임을 직접 확인해야 합니다.',
        '회사는 생년월일 또는 실명 기반 연령인증 정보를 수집하지 않습니다.',
        '회사가 이용자가 만 16세 미만임을 알게 된 경우 서비스 이용을 제한하거나 이용계약을 해지하고 관련 정보를 개인정보처리방침에 따라 처리할 수 있습니다.',
      )],
    },
    {
      heading: '제4조 계정과 이용자의 책임',
      blocks: [ol(
        '이용자는 자신의 계정정보를 안전하게 관리해야 하며 타인에게 계정을 양도·대여하거나 부정하게 사용하게 해서는 안 됩니다.',
        '하나의 회원 계정 안에서 서비스가 제공하는 일반모드·경쟁모드 등 복수의 가상 투자계정을 이용하는 것은 다중 계정 이용으로 보지 않습니다.',
        '복수의 회원 계정을 보유한 사실만으로 약관 위반으로 보지는 않습니다. 다만 한 사람이 복수의 회원 계정을 이용하여 시즌 순위·등급·보상에 부당한 영향을 미치거나 부당한 이익을 얻는 행위는 금지됩니다.',
      )],
    },
    {
      heading: '제5조 다중 계정 악용 금지',
      blocks: [ul(
        '위험이 다른 거래를 계정별로 나누고 성과가 좋은 계정만 활용하여 시즌 결과에 부당한 영향을 미치는 행위',
        '복수 계정 간 사전 협의 또는 정보 공유를 통해 특정 계정의 성과를 인위적으로 높이는 행위',
        '복수 계정으로 가입·퀘스트·광고 등 보상을 반복 수령하는 행위',
        '계정을 양도·대여하여 타인이 대신 시즌에 참가하는 행위',
      )],
    },
    {
      heading: '제6조 자동화 도구 및 비정상 이용',
      blocks: [ol(
        '앱이 아닌 외부 프로그램을 통해 API를 호출하여 주문, 가입, 보상 수령 등을 자동화하는 행위를 금지합니다.',
        '앱이 제공하는 조건주문·손절·익절 기능, 회사가 공식적으로 제공하는 자동화 기능, 접근성 도구 또는 비밀번호 관리자 등 일반적인 보조도구의 정상 이용은 예외로 합니다.',
        '서비스의 시세·콘텐츠를 비정상적으로 대량 수집하거나 무단으로 재배포하는 행위를 금지합니다.',
      )],
    },
    {
      heading: '제7조 이용제한',
      blocks: [
        p('회사는 위반의 내용, 정도, 반복성 및 서비스에 미치는 영향을 고려하여 경고, 일시 이용제한, 시즌 실격·순위 제외, 영구 이용제한 또는 중대한 경우 계정 삭제 등 필요한 조치 중 하나 이상을 할 수 있습니다. 각 조치는 반드시 순차적으로 적용되는 것은 아니며, 긴급하거나 중대한 악용은 일부 단계를 생략할 수 있습니다.'),
        ul(
          '타인의 계정 도용',
          '서비스 또는 API의 비정상 이용',
          '매크로·봇 등 금지된 자동화',
          '취약점 악용',
          '시즌·랭킹 조작',
          '부정한 다중 계정 이용',
          '다른 사용자 또는 서비스 운영 방해',
          '허위·부정한 방법으로 보상 취득',
          '관련 법령 또는 본 약관의 중대한 위반',
          '시세·콘텐츠의 무단 수집 및 재배포',
          '타인 사칭 또는 부적절한 닉네임 사용',
          '다른 이용자에 대한 괴롭힘',
        ),
        p('회사는 원칙적으로 조치 사유와 이의 제기 방법을 안내하고 소명 기회를 제공합니다. 긴급한 경우 필요한 조치를 우선 적용한 뒤 사후 통지할 수 있습니다. 이용자는 앱의 문의하기를 통해 이의를 제기할 수 있습니다.'),
      ],
    },
    {
      heading: '제8조 시즌 운영과 결과 정정',
      blocks: [ol(
        '확정된 시즌 결과는 원칙적으로 유지합니다.',
        '시스템 오류, 시세 데이터 오류, 부정행위 또는 명백한 정산 오류가 확인된 경우 회사는 필요한 범위에서 순위·등급·성과를 정정할 수 있습니다.',
        '정정 시 회사는 대상자에게 사유를 안내하고 정정 기록을 보존합니다.',
        '이미 지급된 보상이 정정 결과와 불일치하게 된 경우 회사는 합리적인 범위에서 조정 또는 회수할 수 있습니다.',
        '시즌 연장, 무효, 재산정 및 정정 절차의 세부 기준은 별도의 시즌 운영규정에서 정할 수 있습니다.',
      )],
    },
    {
      heading: '제9조 시세 및 시스템 장애',
      blocks: [ol(
        '서비스의 시세는 외부 시장데이터 제공업체에서 수신하며 지연, 오류 또는 일시적인 중단이 발생할 수 있습니다.',
        '회사는 유효한 가격 근거를 확인할 수 없는 경우 잘못된 가격으로 거래가 처리되지 않도록 주문을 거부하거나 보류할 수 있습니다.',
        '중대한 시스템 장애 또는 시세 오류가 시즌 결과에 영향을 미친 경우 회사는 별도 운영규정에 따라 시즌을 연장하거나 결과를 재산정·정정할 수 있습니다.',
      )],
    },
    {
      heading: '제10조 회원탈퇴',
      blocks: [ol(
        '이용자는 앱의 MY → 설정 → 회원탈퇴 또는 회사가 제공하는 웹 계정 삭제 페이지를 통해 탈퇴할 수 있습니다.',
        '탈퇴가 확정되면 기존 계정은 복구되지 않습니다. 동일한 이메일로 다시 가입할 수 있으나 기존 거래기록이나 투자계정은 복원되지 않습니다.',
        '회원 식별정보는 개인정보처리방침에 따라 삭제하거나 탈퇴회원용 임의 식별정보로 대체합니다.',
        '모의투자 기록은 개인 식별정보와의 연결을 제거하고, 확정된 시즌·랭킹 결과 유지에 필요한 범위의 기록만 보관할 수 있습니다.',
      )],
    },
    {
      heading: '제11조 서비스 변경 및 종료',
      blocks: [p('회사는 서비스의 안정적인 운영, 기능 개선, 사업 또는 기술상 필요에 따라 서비스의 전부 또는 일부를 변경할 수 있습니다. 이용자에게 중요한 영향을 미치는 변경은 서비스 내 공지 또는 회사 웹사이트 등을 통해 안내합니다.')],
    },
    {
      heading: '제12조 책임의 제한',
      blocks: [ol(
        '회사는 모의투자 결과를 근거로 이용자가 실제 금융거래를 하여 발생한 손익을 보장하지 않습니다.',
        '회사는 합리적인 기술적·관리적 조치를 취하더라도 외부 시장데이터 제공업체, 통신망 또는 불가항력적 사유로 발생하는 지연·중단을 완전히 방지할 수 없음을 안내합니다.',
        '본 조항은 회사의 고의 또는 중대한 과실로 인한 법적 책임까지 배제하는 취지가 아닙니다.',
      )],
    },
    {
      heading: '제13조 문의',
      blocks: [p('서비스 및 약관 관련 문의:'), { kind: 'link', label: CONTACT, url: `mailto:${CONTACT}` }],
    },
    {
      heading: '제14조 약관의 변경',
      blocks: [p('회사는 본 약관을 변경하는 경우 시행일과 변경 내용을 서비스 내 공지 또는 회사 웹사이트를 통해 사전에 안내합니다.')],
    },
  ],
};

export const PRIVACY_DOCUMENT: LegalDocument = {
  kind: 'privacy',
  title: '개인정보처리방침',
  version: PRIVACY_VERSION,
  summary: [
    '회원가입·로그인·계정 관리를 위해 이메일, 비밀번호(해시 저장), 닉네임 등 필수 정보를 처리하고, 이용조건과 동의 이력 관리를 위해 만 16세 이상 확인 여부, 약관 버전, 동의 시각을 처리합니다. (2항)',
    '프로필 사진은 선택 항목입니다. 푸시알림을 허용하면 Expo Push Token, 기기 플랫폼 정보 등 알림 전달에 필요한 정보를 처리합니다. (2항)',
    '서비스를 이용하면 가상 투자계정, 가상자금 잔액, 주문·체결 내역, 보유종목, 선물 포지션, 손익·수익률, 시즌 참가·순위·등급, 친구 관계, 고객문의, 알림 설정 기록이 생성되며, 보안·세션 관리·장애 대응을 위해 IP 주소, User-Agent 등 접속정보가 자동으로 생성됩니다. (2항)',
    '실명, 전화번호, 생년월일, 성별, 주소, 위치정보, 연락처, 마이크 녹음정보는 수집하지 않습니다. 회사 서버는 광고 ID를 수집하거나 저장하지 않습니다. (2항)',
    '광고 성과 측정은 선택 항목입니다. 따로 동의한 경우에만 앱 설치·실행·회원가입 완료 기록과 광고 식별자 등 기기 정보를 Meta Platforms, Inc.에 제공해 Facebook·Instagram 광고의 성과를 측정하고 최적화하며(iOS는 앱 추적 허용도 필요), 동의하지 않아도 서비스 이용에 제한이 없고 MY → 설정에서 언제든 철회할 수 있습니다. 앱 안 광고를 제공하는 Google AdMob은 광고 제공·측정과 부정 이용 방지를 위해 광고 ID 등 기기 정보를 처리할 수 있습니다. (2항·4항·6항)',
    '항목별 기준에 따라 보관한 뒤 삭제합니다. 예를 들어 로그인 세션·접속정보는 세션 만료 또는 폐기 후 90일, 서버 오류 로그는 30일, 운영·보안 감사로그는 1년, 고객문의는 처리 완료 후 3년간 보관합니다. (3항)',
    '회원탈퇴 시 이메일·닉네임·비밀번호 해시 등 직접 식별정보는 삭제하거나 탈퇴회원용 임의 식별정보로 대체하고, 프로필 사진·친구 관계·푸시 토큰·개인 설정은 삭제합니다. 모의투자·시즌 기록은 개인 식별정보와의 연결을 제거하고 확정된 시즌 결과 유지에 필요한 범위만 보관합니다. (3항·5항)',
    'Render, Cloudflare R2, Resend, Expo 등에 개인정보 처리를 위탁하며, 일부 정보는 싱가포르·미국 등 국외에서 처리될 수 있습니다. 업체별 처리 목적·항목과 처리 지역·보관정책은 전문 4항에서 확인할 수 있습니다. (4항)',
    `앱의 MY → 설정 → 회원탈퇴 또는 웹 계정 삭제 페이지에서 계정을 삭제할 수 있으며, 개인정보 관련 문의는 ${CONTACT}로 할 수 있습니다. (6항·9항)`,
  ],
  intro: '주식회사 낭화(이하 “회사”)는 Trading Class 서비스 이용자의 개인정보를 중요하게 여기며, 관련 법령과 서비스 운영정책에 따라 개인정보를 처리합니다.',
  sections: [
    {
      heading: '1. 개인정보의 처리 목적',
      blocks: [ul(
        '회원가입, 로그인, 이메일 인증 및 계정 관리',
        '가상 투자계정 생성, 모의 주문·체결·보유자산·손익 계산 등 서비스 제공',
        '시즌 참가, 순위·등급 산정 및 확정 결과 유지',
        '친구 기능, 고객문의, 공지 및 푸시알림 제공',
        '앱 안 광고 제공(Google AdMob)',
        `광고 성과 측정(선택 동의 시) · ${AD_MEASUREMENT_TRANSFER.purpose}`,
        '부정 이용 방지, 계정 보안, 운영 감사, 장애 분석 및 서비스 안정성 확보',
      )],
    },
    {
      heading: '2. 처리하는 개인정보 항목',
      blocks: [
        {
          kind: 'table',
          columns: ['구분', '처리 항목', '필수/선택', '이용 목적'],
          rows: [
            ['회원가입', '이메일, 비밀번호(해시 저장), 닉네임, 내부 사용자 ID, 이메일 인증 여부', '필수', '회원가입·로그인·계정관리'],
            ['연령·약관 확인', '만 16세 이상 확인 여부, 약관 버전, 동의 시각', '필수', '서비스 이용조건 및 동의 이력 관리'],
            ['프로필', '프로필 사진', '선택', '프로필 표시'],
            ['서비스 이용', '가상 투자계정, 가상자금 잔액, 주문·체결 내역, 보유종목, 선물 포지션, 손익·수익률, 시즌 참가·순위·등급, 친구 관계, 고객문의, 알림 설정', '서비스 이용 시 생성', '모의투자 기능 및 시즌 운영'],
            ['검색', '종목 검색어', '서비스 이용 시', '검색 결과 제공. 사용자별 검색 이력을 별도로 영구 보관하지 않음'],
            ['접속·보안', 'IP 주소, User-Agent, 로그인 세션 정보, 요청 식별자, 오류·진단정보', '자동 생성', '보안, 세션 관리, 운영 감사, 장애 대응'],
            ['푸시알림', 'Expo Push Token, 기기 플랫폼 정보, 알림 전달에 필요한 내부 식별정보', '알림 허용 시', '주문 체결·강제청산·주문 실패·친구 요청·공지·시즌 관련 알림 제공'],
            ['이메일 인증', '인증코드 해시, 인증 시도 횟수, 만료시각, 요청 횟수 제한용 IP 해시', '인증 과정에서 생성', '회원가입·비밀번호 재설정·계정삭제 본인확인'],
            ['광고 성과 측정', AD_MEASUREMENT_TRANSFER.items, '선택(별도 동의)', AD_MEASUREMENT_TRANSFER.purpose],
            ['앱 안 광고', '광고 ID 등 기기 식별정보, 기기·앱 정보, IP 주소, 광고 노출·클릭 정보', '광고가 표시될 때 Google AdMob이 처리', '앱 안 광고 제공·측정, 부정 이용 방지'],
          ],
        },
        p('회사는 실명, 전화번호, 생년월일, 성별, 주소, 위치정보, 연락처, 마이크 녹음정보를 수집하지 않습니다. 회사 서버는 광고 ID를 수집하거나 저장하지 않습니다. 광고 ID는 광고 성과 측정에 동의한 경우에만 Meta에 제공되며(iOS는 앱 추적 허용도 필요), 앱 안 광고를 제공하는 Google AdMob은 기기의 광고 ID 설정에 따라 이를 처리할 수 있습니다.'),
        p('광고 성과 측정 정보에는 이메일, 닉네임, 회원 ID, 가상자금 잔액·수익률·포트폴리오, 주문·체결·거래 기록, 지갑·원장·시즌 정보가 포함되지 않습니다.'),
      ],
    },
    {
      heading: '3. 개인정보의 보유 및 이용기간',
      blocks: [
        {
          kind: 'table',
          columns: ['항목', '보유·삭제 기준'],
          rows: [
            ['로그인 세션·접속정보(IP, User-Agent)', '세션 만료 또는 폐기 후 90일 보관 뒤 삭제'],
            ['서버 오류 로그', '30일'],
            ['운영·보안 감사로그', '1년'],
            ['고객문의', '처리 완료 후 3년'],
            ['이메일 인증 기록', '인증코드 만료(10분) 후 24시간이 지나면 자동 삭제. 회원탈퇴 시에도 삭제'],
            ['인증 요청 횟수 제한용 IP 해시', '만료 후 24시간'],
            ['일반 푸시 발송 기록', '30일'],
            ['시즌 최종 결과 알림 중복방지 기록', '15일'],
            ['푸시 토큰', '로그아웃, 알림 권한 해제, 무효 응답 또는 회원탈퇴 시 삭제'],
            ['프로필 이미지', '교체·삭제 또는 회원탈퇴 시 삭제'],
            ['광고 성과 측정 동의 여부', '이용자의 기기에 저장. 철회하면 변경되고 앱을 삭제하면 함께 삭제'],
            ['Meta에 제공된 광고 성과 측정 정보', AD_MEASUREMENT_TRANSFER.retention],
            ['회원 식별정보', '회원탈퇴 시 이메일·닉네임·비밀번호 해시 등 직접 식별정보를 삭제하거나 탈퇴회원용 임의 식별정보로 대체'],
            ['모의투자·시즌 기록', '회원탈퇴 시 개인 식별정보와의 연결을 제거하고, 확정된 랭킹·시즌 결과 유지에 필요한 범위의 기록만 보관'],
          ],
        },
        p('관련 법령 또는 분쟁 대응을 위해 별도 보존이 필요한 정보가 있는 경우 해당 목적 달성에 필요한 최소한의 범위와 기간 동안 보관한 뒤 삭제합니다.'),
      ],
    },
    {
      heading: '4. 개인정보의 처리위탁, 제3자 제공 및 국외 처리',
      blocks: [{
        kind: 'table',
        columns: ['업체', '처리 목적·항목', '확인된 처리 지역 또는 보관정책'],
        rows: [
          ['Render', 'API 서버, PostgreSQL 데이터베이스, Key Value 저장소 운영. 계정정보·인증 세션·가상 투자 및 서비스 운영정보 처리', '확인된 운영 구성의 주요 리전: Singapore'],
          ['Cloudflare, Inc. (R2)', '사용자가 선택적으로 등록한 프로필 이미지 저장', 'Asia-Pacific(APAC)'],
          ['Resend', '이메일 인증번호 발송. 수신자 이메일 주소, 인증메일 내용 및 발송정보 처리', '이메일 및 발송기록은 미국에서 처리될 수 있으며 일반 요금제 기준 30일 보관, 백업 7일'],
          ['Expo', '푸시알림 중계. 푸시 토큰, 알림 제목·본문 및 전달에 필요한 내부 식별정보 처리', '미국 리전의 Google Cloud 인프라에서 처리. 푸시 수신 확인 기록은 24시간 후 삭제'],
          ['Google Firebase Cloud Messaging (FCM)', 'Android 푸시알림 전달. 푸시 토큰, Firebase 설치 식별자, 알림 전달정보 처리 가능', '미전달 메시지는 설정된 유효기간에 따라 최대 28일 보관될 수 있음'],
          ['Apple Push Notification service (APNs)', 'iOS 푸시알림 전달. 기기 푸시 토큰과 알림 전달정보 처리', '미전달 메시지는 설정에 따라 최대 30일 보관될 수 있음'],
          ['Logo.dev', '종목 로고 제공. 기능 사용 시 IP 주소, 요청 종목의 티커 또는 ISIN, 요청 시각 등이 전달될 수 있음', '미국으로 이전될 수 있으며 보관기간은 업체 정책에 따름'],
          ['Tiingo, Binance 등 시장데이터 제공업체', '시장가격 등 시장데이터 수신', '사용자의 이메일이나 개인 가상거래기록을 전달하기 위한 용도로 사용하지 않음'],
        ],
      },
      p('다음 업체는 회사의 위탁을 받는 것이 아니라 각자의 목적과 정책에 따라 정보를 처리합니다.'),
      {
        kind: 'table',
        columns: ['받는 자', '목적', '항목', '이전 국가·방법', '보유 기간'],
        rows: [
          [AD_MEASUREMENT_TRANSFER.recipient, `${AD_MEASUREMENT_TRANSFER.purpose} (별도 선택 동의 시)`, '2항의 광고 성과 측정 항목', AD_MEASUREMENT_TRANSFER.transfer, AD_MEASUREMENT_TRANSFER.retention],
          ['Google LLC (AdMob)', '앱 안 광고 제공·측정, 부정 이용 방지', '2항의 앱 안 광고 항목', '미국 등 Google이 정보를 처리하는 국가, 광고가 표시될 때 인터넷으로 전송', 'Google의 정책에서 정한 기간'],
        ],
      },
      { kind: 'link', label: AD_MEASUREMENT_NOTICE.privacyPolicy, url: AD_MEASUREMENT_TRANSFER.privacyUrl },
      { kind: 'link', label: AD_MEASUREMENT_NOTICE.contact, url: AD_MEASUREMENT_TRANSFER.privacyContactUrl },
      p(AD_MEASUREMENT_NOTICE.excluded)],
    },
    {
      heading: '5. 개인정보의 파기 및 회원탈퇴 시 처리',
      blocks: [
        p('회원탈퇴가 확정되면 계정 접근과 신규 거래를 즉시 차단하고 로그인 세션을 무효화합니다.'),
        ul(
          '이메일, 닉네임, 비밀번호 해시 등 회원을 직접 식별하는 정보는 삭제하거나 탈퇴회원용 임의 식별정보로 대체합니다.',
          '프로필 사진, 친구 관계, 푸시 토큰 및 개인 설정은 삭제합니다.',
          '모의투자 기록은 개인 식별정보와의 연결을 제거하고, 이미 확정된 시즌에서 다른 참가자의 순위·등급 등 결과를 유지하는 데 필요한 최소 범위만 보관합니다.',
          '보존되는 시즌 결과에서 기존 닉네임 대신 탈퇴회원 표시와 임의 식별문자를 사용할 수 있습니다.',
        ),
        p('Cloudflare R2에 저장된 프로필 원본 이미지는 삭제 또는 회원탈퇴 시 삭제를 시도하며, 저장소 장애 등으로 실패하면 정리 작업을 통해 재시도합니다. 원본 삭제 이후에도 CDN 또는 이용자 기기의 캐시는 일정 기간 남을 수 있습니다.'),
      ],
    },
    {
      heading: '6. 이용자의 권리 및 계정 삭제',
      blocks: [
        p('이용자는 앱의 MY → 설정 → 회원탈퇴에서 본인 확인 후 계정을 삭제할 수 있습니다. 앱을 설치하지 않은 경우에도 아래 웹페이지에서 가입 이메일 인증을 통해 계정 삭제를 요청할 수 있습니다.'),
        { kind: 'link', label: 'Trading Class 계정 삭제 페이지', url: ACCOUNT_DELETION_PAGE_URL },
        p('탈퇴가 완료된 계정은 복구되지 않습니다. 같은 이메일로 다시 가입할 수 있으나 기존 거래기록이나 투자계정은 복원되지 않습니다.'),
        p(`${AD_MEASUREMENT_NOTICE.withdrawal} 철회 전 이미 전송된 데이터는 Meta의 정책에 따라 처리됩니다. iOS에서는 기기 설정의 개인정보 보호 및 보안 → 추적에서 앱 추적 허용을 끌 수 있고, Android에서는 기기 설정의 광고 메뉴에서 광고 ID를 삭제하거나 재설정할 수 있습니다.`),
      ],
    },
    {
      heading: '7. 개인정보 보호를 위한 조치',
      blocks: [ul(
        '앱과 서버 간 REST API 통신에 HTTPS, 실시간 통신에 WSS 사용',
        '비밀번호 및 서버 보관용 갱신 토큰 해시 처리',
        'JWT 기반 접근 토큰 및 갱신 토큰 사용',
        '이메일 인증번호 만료시간, 재발송 간격, 입력 시도 횟수 제한 적용',
      )],
    },
    {
      heading: '8. 만 16세 미만 이용자',
      blocks: [p('Trading Class는 만 16세 이상 이용자를 대상으로 합니다. 회원가입 시 이용자는 본인이 만 16세 이상임을 직접 확인해야 하며, 회사는 이를 위해 생년월일이나 실명 기반 연령인증 정보를 수집하지 않습니다. 회사가 이용자가 만 16세 미만임을 알게 된 경우 서비스 이용을 제한하거나 이용계약을 해지하고 관련 정보를 삭제 또는 필요한 범위에서 처리할 수 있습니다.')],
    },
    {
      heading: '9. 개인정보 관련 문의',
      blocks: [p('개인정보 및 계정 관련 문의:'), { kind: 'link', label: CONTACT, url: `mailto:${CONTACT}` }],
    },
    {
      heading: '10. 개인정보처리방침의 변경',
      blocks: [p('회사는 본 방침을 변경하는 경우 서비스 내 공지 또는 회사 웹사이트를 통해 시행 전에 안내합니다.')],
    },
  ],
};

export const LEGAL_DOCUMENTS: Record<LegalDocumentKind, LegalDocument> = {
  terms: TERMS_DOCUMENT,
  privacy: PRIVACY_DOCUMENT,
};

/** Every word of the full text in reading order (tests compare it with the reviewed source). */
export function legalDocumentText(document: LegalDocument): string[] {
  const lines: string[] = [document.title];
  if (document.intro) lines.push(document.intro);
  for (const section of document.sections) {
    lines.push(section.heading);
    for (const block of section.blocks) {
      if (block.kind === 'paragraph') lines.push(block.text);
      else if (block.kind === 'list') lines.push(...block.items);
      else if (block.kind === 'table') {
        // As drawn: one card per row, each cell under its column's name.
        for (const row of block.rows) row.forEach((cell, index) => lines.push(block.columns[index], cell));
      } else lines.push(block.label);
    }
  }
  return lines;
}
