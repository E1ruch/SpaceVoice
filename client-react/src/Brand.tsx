export function Brand({ size = 32 }: { size?: number }) {
  return (
    <span className="brand">
      <img src="/zvonli.svg" width={size} height={size} alt="" />
      Звонли
    </span>
  )
}
