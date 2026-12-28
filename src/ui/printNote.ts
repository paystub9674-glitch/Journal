import type { Attachment } from '../core/model';
import { inMemory } from '../core/db';
import { readAttachment } from '../core/store';
import { isNative, Saver } from '../core/native';
import { bigPages } from '../sheet/derive';
import { sheetKind } from '../sheet/kind';

let done = () => {};

/** 종이에 놓을 메모 */
export interface Paper { title: string; sub: string; html: string; attachments: Attachment[] }

/** 메모를 흰 종이에 놓을 모양으로 만든다. 다 쓰면 close를 불러 그림을 놓아준다. */
export async function layPaper(o: Paper): Promise<{ box: HTMLElement; close: () => void }> {
  const urls: string[] = [];
  const box = document.createElement('div');
  box.className = 'paper';
  const add = (tag: string, text: string) => text && (box.appendChild(document.createElement(tag)).textContent = text);
  add('h1', o.title);
  add('small', o.sub);
  const body = box.appendChild(document.createElement('div'));
  body.innerHTML = o.html;
  const picture = (b: Blob) => {
    const img = document.createElement('img');
    urls.push((img.src = URL.createObjectURL(b)));
    return img;
  };
  await Promise.all([...body.querySelectorAll<HTMLElement>('[data-photo], [data-sheet], [data-file]')].map(async (el) => {
    const a = o.attachments.find((x) => x.id === el.getAttribute('attId'));
    el.textContent = '';
    if (!a) return;
    const kind = sheetKind(a);
    const name = document.createElement('p');
    name.className = 'file';
    name.textContent = `첨부: ${a.name}`;
    const named = kind !== 'paper' && kind !== 'image';
    try {
      const pages = !kind ? [] : kind === 'image' && !a.ink ? [await readAttachment(a)] : await bigPages(a);
      el.append(...(named ? [name] : []), ...pages.map(picture));
    } catch {
      // 파일을 받지 못했거나 그릴 수 없으면 이름만 남긴다
      el.append(name);
    }
  }));
  for (const c of body.querySelectorAll('input')) c.replaceWith(c.checked ? '☑' : '☐');
  await Promise.all([...box.querySelectorAll('img')].map((i) => i.decode().catch(() => {})));
  return { box, close: () => { box.remove(); urls.forEach((u) => URL.revokeObjectURL(u)); } };
}

/**
 * 메모 하나를 인쇄 화면으로 넘긴다. 거기서 'PDF로 저장'을 고르면 글자를 찾고 복사할 수 있는 PDF가 된다.
 * 본문을 인쇄할 때만 보이는 자리에 따로 그려 두므로, 지금 화면의 색과 크기는 종이에 나오지 않는다.
 */
export async function printNote(o: Paper) {
  done();
  const { box, close } = await layPaper(o);
  box.id = 'print-note';
  const was = document.title;
  // 저장할 때 파일 이름이 된다
  const name = inMemory() ? '메모' : o.title.replace(/[\\/:*?"<>|\n]/g, ' ').trim().slice(0, 80) || '메모';
  document.body.append(box);
  document.documentElement.classList.add('printing');
  document.title = name;
  let late: ReturnType<typeof setTimeout> | undefined;
  done = () => {
    done = () => {};
    clearTimeout(late);
    close();
    document.documentElement.classList.remove('printing');
    if (document.title === name) document.title = was;
  };
  if (isNative) return void (await Saver.print({ name }).finally(done));
  window.print();
  // 휴대폰의 브라우저는 인쇄 화면이 아직 떠 있는데도 먼저 돌아온다
  late = setTimeout(done, matchMedia('(pointer: coarse)').matches ? 120_000 : 1000);
}
