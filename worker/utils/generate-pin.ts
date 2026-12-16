export function generatePin(): string {
	const values = new Uint32Array(1);

	crypto.getRandomValues(values);

	return String(100000 + (values[0] % 900000));
}