/**
 * This demo's navigation on the shared header code: the titles of its controls. The
 * nav-7 glyphs and the help dialog are js/shell/navigation.js, the dataset picker js/shell/header.js
 * (citymeter-shell: edit those in every repository at once, js/shell/manifest.json).
 */
import {installNavigation, NAV_GLYPHS, NAV_ICON_CONTRACT} from './shell/navigation.js';
import {installHeader} from './shell/header.js';

export {NAV_GLYPHS, NAV_ICON_CONTRACT};

const TITLES = {
  'fit-map': 'ปรับแผนที่ให้เห็นทุกถนนตามตัวกรอง',
  'bangkok-map': 'กลับไปดูพื้นที่กรุงเทพฯ',
  'toggle-3d': 'สลับมุมมอง 3 มิติ (แท่งปริมาณจราจร อาคาร) กับแผนผัง 2 มิติ',
  'mobile-panel': 'เปิดแผงข้อมูลและตัวกรอง',
  'open-help': 'เปิดวิธีใช้',
  'toggle-insights': 'เปิดหรือย่อกราฟเปรียบเทียบ',
  'open-table': 'เปิดตารางถนนตามตัวกรอง',
  'toggle-table': 'ปิดตารางและกลับไปแผนที่',
  'search': 'ค้นหาชื่อถนน ช่วงทาง รหัสทางหลวง หรือจังหวัด',
  'type': 'กรองตามประเภทถนนในทะเบียนของหน่วยงาน',
  'agency': 'กรองตามหน่วยงานที่ดูแลตามแหล่ง',
  'province': 'กรองตามจังหวัด (จังหวัดที่มีจุดกึ่งกลางของแนว)',
  'prev-page': 'ดูหน้าก่อนหน้าของตาราง',
  'next-page': 'ดูหน้าถัดไปของตาราง',
  'tab-traffic': 'ช่วงทางเรียงตามปริมาณจราจรของชุดที่เลือก',
  'tab-agencies': 'ระเบียนถนนต่อผู้ดูแลในชีตวิจัย',
  'tab-length': 'ความยาวโครงข่ายทางการต่อหมวดของ สนข.',
};

if (typeof document !== 'undefined') {
  installNavigation({titles: TITLES, pictogramProbe: ''});
  installHeader();
}
