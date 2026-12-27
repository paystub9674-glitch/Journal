import { describe, expect, it } from 'vitest';
import { alike } from '../src/core/alike';

const notes = [
  { title: '장보기', body: '우유와 달걀을 삽니다' },
  { title: '10월 배관 점검 회의록', body: '지하 2층 펌프실 배관을 점검합니다' },
  { title: '여행 준비', body: '비행기 표와 숙소' },
  { title: '', body: '펌프실 열쇠는 관리실에 있습니다' },
  { title: 'Revit 단축키', body: '' },
  { title: '주간 보고', body: '이번 주에 한 일을 적습니다' }
];
const near = (title: string, body = '', list = notes) => alike({ title, body }, list, (x) => x).map((x) => list.indexOf(x));

describe('비슷한 메모와 일정 찾기', () => {
  it('토씨가 붙어도 제목이 비슷한 것을 먼저 권한다', () => {
    expect(near('배관점검 회의')[0]).toBe(1);
    expect(near('여행을 준비하는 날')[0]).toBe(2);
    expect(near('revit 교육')).toEqual([4]);
  });
  it('장소와 설명에 적힌 말도 본다', () => {
    expect(near('현장 방문', '펌프실에서 만나 열쇠를 받아 배관을 봅니다').slice(0, 2).sort((a, b) => a - b)).toEqual([1, 3]);
  });
  it('닮은 데가 없거나 흔한 말만 같으면 권하지 않는다', () => {
    expect(near('치과')).toEqual([]);
    expect(near('있습니다', '입니다 합니다 에서')).toEqual([]);
    expect(near('')).toEqual([]);
    expect(near('회의', '', [])).toEqual([]);
  });
  it('같은 만큼 비슷하면 가까운 날의 것이 먼저다', () => {
    const list = [{ title: '주간 회의', far: 1 }, { title: '주간 회의', far: 0 }];
    expect(alike({ title: '주간 회의 준비' }, list, (x) => ({ title: x.title }), 6, (x) => 1 - x.far)[0]).toBe(list[1]);
  });
  it('긴 메모가 많아도 바로 찾는다', () => {
    const many = Array.from({ length: 3000 }, (_, i) => ({ title: `메모 ${i}`, body: `${i}번째로 적은 여러 가지 이야기 `.repeat(200) }));
    many[1234].title = '소방 설비 검토';
    const t = performance.now();
    expect(near('소방 설비 회의', '', many)[0]).toBe(1234);
    expect(performance.now() - t).toBeLessThan(3000);
  });
});
