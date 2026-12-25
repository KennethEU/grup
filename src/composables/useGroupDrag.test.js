import { describe, it, expect, vi, beforeEach } from 'vitest';
import { reactive } from 'vue';

vi.mock('../js/modules/storage.js', () => ({ saveGroupsToStorage: vi.fn() }));
vi.mock('../js/modules/classActions.js', () => ({ autoSave: vi.fn() }));

import { useGroupDrag } from './useGroupDrag.js';
import { startDrag, endDrag, setSwapTarget, swapTarget } from './useDragDrop.js';

// Et kort må ikke blive hængende, når browseren aldrig sender `dragleave` til
// det (set i Firefox med en hurtig mus, 637. gennemsyn). Testene her sender
// derfor med vilje ingen dragleave.
describe('kortet, musen er over under et træk', () => {
    let groupA, groupB, a, b, list;
    const over = (card) => card.onDragOver({
        currentTarget: list, clientY: 0, preventDefault() {}, stopPropagation() {},
    });
    const previews = (card) => card.membersWithPreview.value.filter(m => m.isPreview).length;

    beforeEach(() => {
        endDrag();
        list = document.createElement('ul');
        document.body.append(list);
        groupA = reactive({ name: 'Group 1', members: ['Anna', 'Bo'], locked: false });
        groupB = reactive({ name: 'Group 2', members: ['Carl', 'Dina'], locked: false });
        a = useGroupDrag({ group: groupA }, { info: m => ({ name: m }) });
        b = useGroupDrag({ group: groupB }, { info: m => ({ name: m }) });
    });

    it('kun ét kort viser pladsholderen, også uden dragleave fra det forrige', () => {
        startDrag('Anna', groupA);
        over(a);
        expect(previews(a)).toBe(1);
        over(b);
        expect(b.isDragOver.value).toBe(true);
        expect(a.isDragOver.value).toBe(false);
        expect(previews(a) + previews(b)).toBe(1);
    });

    it('et afbrudt træk efterlader intet kort, der tror, musen er over det', () => {
        startDrag('Anna', groupA);
        over(b);
        endDrag();
        expect(b.isDragOver.value).toBe(false);
        startDrag('Bo', groupA);          // næste træk begynder uden pladsholder hos B
        expect(previews(b)).toBe(0);
    });

    it('musen uden for listerne rydder kortet og byttet', () => {
        startDrag('Anna', groupA);
        over(b);
        setSwapTarget({ groupName: 'Group 2', memberId: 'Carl', name: 'Carl' });
        document.body.dispatchEvent(new Event('dragover', { bubbles: true }));
        expect(b.isDragOver.value).toBe(false);
        expect(swapTarget.value).toBe(null);
    });

    it('et byt på det forrige kort gælder ikke, når musen er over et andet', () => {
        startDrag('Anna', groupA);
        over(b);
        setSwapTarget({ groupName: 'Group 2', memberId: 'Carl', name: 'Carl' });
        over(a);
        expect(swapTarget.value).toBe(null);
    });

    it('en fil trukket hen over kortet mærker det ikke', () => {
        over(b);
        expect(b.isDragOver.value).toBe(false);
    });
});
