/** The Atlas mark: an ink tile with two route stops. */
export const BrandMark = ({ size = 16 }: { size?: number }) => (
	<svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
		<rect width="16" height="16" rx="5" fill="var(--ink)" />
		<circle cx="4.8" cy="4.8" r="2" fill="var(--on-ink)" />
		<circle cx="11.2" cy="11.2" r="2" fill="var(--on-ink)" />
	</svg>
);
