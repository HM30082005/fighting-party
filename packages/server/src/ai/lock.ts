/** `pnpm ai:lock`: adds new prompt version files to prompts/prompts.lock.json (never changes existing entries). */
import { checkLock, lockNewPrompts } from './prompts.ts';

const added = lockNewPrompts();
console.log(added.length ? `Locked: ${added.join(', ')}` : 'No new prompt files to lock.');
const { changed } = checkLock();
if (changed.length) {
  console.error(`These locked prompts were edited: ${changed.join(', ')}. Undo the edit and put it in a new version file.`);
  process.exit(1);
}
