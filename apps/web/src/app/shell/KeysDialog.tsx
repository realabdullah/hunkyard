import { Dialog, Kbd } from "../../system";
import { keymap, shortcutIds } from "../keys/keymap";
import styles from "./Shell.module.css";

const groups = [...new Set(shortcutIds.map((id) => keymap[id].group))];

/** Every key the app answers, read from the same table the hotkeys use, so the list can't drift. */
export const KeysDialog = ({ open, onClose }: { open: boolean; onClose: () => void }) => (
	<Dialog open={open} onClose={onClose} title="Keyboard shortcuts" description="Every action also has a button or a command." size="md">
		<div className={styles.keyGroups}>
			{groups.map((group) => (
				<section key={group} aria-labelledby={`keys-${group}`}>
					<h3 id={`keys-${group}`} className={styles.keyGroup}>
						{group}
					</h3>
					<dl className={styles.keyList}>
						{shortcutIds
							.filter((id) => keymap[id].group === group)
							.map((id) => (
								<div key={id} className={styles.keyRow}>
									<dt>{keymap[id].label}</dt>
									<dd>
										<Kbd keys={keymap[id].keys} />
									</dd>
								</div>
							))}
					</dl>
				</section>
			))}
		</div>
	</Dialog>
);
