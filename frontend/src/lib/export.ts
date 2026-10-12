import type { Chat } from '../types';
export function saveFile(content: BlobPart, name: string, type = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function exportChat(chat: Chat, format: 'markdown' | 'pdf') {
  const text =
    '# ' +
    chat.title +
    '\n\n' +
    (chat.messages || [])
      .map(
        (m) =>
          '## ' +
          (m.role === 'user' ? 'Вы' : 'CompanyAI') +
          '\n\n' +
          m.content +
          (m.sources?.length
            ? '\n\nИсточники:\n' +
              m.sources
                .map((s) => '[' + s.index + '] ' + s.name + ' · ' + s.locator + ' · v' + s.version)
                .join('\n')
            : ''),
      )
      .join('\n\n---\n\n');
  if (format === 'markdown') {
    saveFile(text, 'companyai-chat.md', 'text/markdown;charset=utf-8');
    return;
  }
  const popup = window.open('', '_blank');
  if (!popup) throw new Error('Разрешите открытие окна для печати PDF.');
  popup.opener = null;
  popup.document.title = chat.title;
  const style = popup.document.createElement('style');
  style.textContent =
    'body{font:14px/1.7 system-ui;margin:40px;color:#202026}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}h1{font-size:24px}@page{margin:18mm}';
  popup.document.head.append(style);
  const title = popup.document.createElement('h1');
  title.textContent = chat.title;
  const body = popup.document.createElement('pre');
  body.textContent = text.replace('# ' + chat.title + '\n\n', '');
  popup.document.body.append(title, body);
  popup.document.close();
  setTimeout(() => {
    popup.focus();
    popup.print();
  }, 100);
}
