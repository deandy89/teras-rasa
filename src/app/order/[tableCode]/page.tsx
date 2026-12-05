import { SelfOrderClient } from "@/components/order/SelfOrderClient";

export default async function OrderPage({
  params,
}: {
  params: Promise<{ tableCode: string }>;
}) {
  const { tableCode } = await params;
  return <SelfOrderClient tableCode={tableCode} />;
}
