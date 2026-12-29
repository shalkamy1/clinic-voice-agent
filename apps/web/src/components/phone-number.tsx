/** `01000000014` is easier to read and dial as `0100 000 0014`. */
export function PhoneNumber({ value }: { value: string }) {
  return <bdi dir="ltr">{value.replace(/^(\d{4})(\d{3})(\d{4})$/, '$1 $2 $3')}</bdi>;
}
