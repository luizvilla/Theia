// SPDX-License-Identifier: LGPL-2.1-only
// W8 (#94): a question whose safe answer is the default. Enter and Escape both keep things as they
// are ("Keep running"); only a click on the other button takes the action. Theia's ConfirmDialog
// cannot say this: its Escape is the cancel button, and here the cancel would be the action.
import { AbstractDialog, DialogProps } from '@theia/core/lib/browser/dialogs';

export interface ChoiceDialogProps extends DialogProps {
    readonly msg: string;
    /** The default: Enter, Escape and closing the dialog all give it. */
    readonly safe: string;
    readonly action: string;
}

export class ChoiceDialog extends AbstractDialog<'safe' | 'action'> {
    protected choice: 'safe' | 'action' = 'safe';

    constructor(protected readonly props: ChoiceDialogProps) {
        super(props);
        const text = document.createElement('div');
        text.className = 'ownstudio-choice-msg';
        text.textContent = props.msg;
        this.contentNode.appendChild(text);
        const action = this.createButton(props.action);
        action.classList.add('secondary');
        action.dataset.choice = 'action';
        this.controlPanel.appendChild(action);
        this.addAction(action, () => { this.choice = 'action'; this.accept(); }, 'click');
        this.appendAcceptButton(props.safe).dataset.choice = 'safe';
    }

    get value(): 'safe' | 'action' {
        return this.choice;
    }

    /** What the person chose; closing the dialog any other way is the safe answer. */
    async ask(): Promise<'safe' | 'action'> {
        const answer = await this.open();
        return answer ?? 'safe';
    }
}

/** W3 round 3: "Does "x" switch the converter on?": Yes, No, or Cancel (Escape, closing: nothing sent, nothing kept). */
export class MarkDialog extends AbstractDialog<'power' | 'safe' | undefined> {
    protected answer: 'power' | 'safe' | undefined;

    constructor(protected readonly props: DialogProps & { msg: string }) {
        super(props);
        const text = document.createElement('div');
        text.className = 'ownstudio-choice-msg';
        text.textContent = props.msg;
        this.contentNode.appendChild(text);
        for (const [label, value] of [['Cancel', undefined], ['No', 'safe'], ['Yes, it switches it on', 'power']] as const) {
            const button = this.createButton(label);
            button.classList.add(value === 'power' ? 'main' : 'secondary');
            button.dataset.mark = value ?? 'cancel';
            this.controlPanel.appendChild(button);
            this.addAction(button, () => {
                if (value) { this.answer = value; this.accept(); } else { this.close(); }
            }, 'click');
        }
    }

    get value(): 'power' | 'safe' | undefined {
        return this.answer;
    }
}
