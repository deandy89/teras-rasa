import { formatRupiah } from "@/lib/format";

export interface ReceiptPayload {
  orderNumber: string;
  tableNumber: string;
  customerName?: string | null;
  cashierName?: string | null;
  paymentMethod: string;
  createdAt: string;
  items: Array<{
    itemName: string;
    quantity: number;
    unitPrice: number;
    notes?: string | null;
  }>;
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
  cashReceived?: number | null;
  cashChange?: number | null;
  gatewayRefId?: string | null;
}

/**
 * Generates raw ESC/POS commands for 58mm / 80mm thermal receipt printers.
 */
export function buildEscPosBuffer(receipt: ReceiptPayload): Uint8Array {
  const lines: number[] = [];
  const encoder = new TextEncoder();

  const pushText = (text: string) => {
    for (const byte of encoder.encode(text)) {
      lines.push(byte);
    }
  };
  const pushCmd = (...bytes: number[]) => {
    lines.push(...bytes);
  };

  const hr = "--------------------------------\n";

  // Initialize printer
  pushCmd(0x1b, 0x40);
  // Center align + Bold
  pushCmd(0x1b, 0x61, 0x01);
  pushCmd(0x1b, 0x45, 0x01);
  pushText("TERAS RASA\n");
  pushCmd(0x1b, 0x45, 0x00);
  pushText("Warisan Nusantara\n");
  pushText(hr);

  // Left align
  pushCmd(0x1b, 0x61, 0x00);
  pushText(`No Order : ${receipt.orderNumber}\n`);
  pushText(`Meja     : ${receipt.tableNumber}\n`);
  if (receipt.customerName) {
    pushText(`Pelanggan: ${receipt.customerName}\n`);
  }
  if (receipt.cashierName) {
    pushText(`Kasir    : ${receipt.cashierName}\n`);
  }
  pushText(
    `Waktu    : ${new Date(receipt.createdAt).toLocaleString("id-ID")}\n`
  );
  pushText(hr);

  for (const item of receipt.items) {
    pushText(`${item.itemName}\n`);
    const left = `  ${item.quantity} x ${formatRupiah(item.unitPrice)}`;
    const right = formatRupiah(item.unitPrice * item.quantity);
    const pad = Math.max(1, 32 - left.length - right.length);
    pushText(`${left}${" ".repeat(pad)}${right}\n`);
    if (item.notes) {
      pushText(`  *${item.notes}\n`);
    }
  }

  pushText(hr);
  const printPair = (label: string, val: string) => {
    const pad = Math.max(1, 32 - label.length - val.length);
    pushText(`${label}${" ".repeat(pad)}${val}\n`);
  };

  printPair("Subtotal", formatRupiah(receipt.subtotal));
  printPair("PPN (11%)", formatRupiah(receipt.taxAmount));
  pushCmd(0x1b, 0x45, 0x01);
  printPair("TOTAL", formatRupiah(receipt.totalAmount));
  pushCmd(0x1b, 0x45, 0x00);
  printPair("Metode", receipt.paymentMethod);

  if (receipt.paymentMethod === "CASH" && receipt.cashReceived != null) {
    printPair("Tunai", formatRupiah(receipt.cashReceived));
    printPair("Kembalian", formatRupiah(receipt.cashChange ?? 0));
  }
  if (receipt.gatewayRefId) {
    pushText(`Ref: ${receipt.gatewayRefId}\n`);
  }

  pushText(hr);
  pushCmd(0x1b, 0x61, 0x01);
  pushText("Terima kasih telah berkunjung\n");
  pushText("Nikmati hangatnya Teras Rasa\n\n\n");

  // Partial cut
  pushCmd(0x1d, 0x56, 0x42, 0x00);

  return new Uint8Array(lines);
}

export async function printViaWebUsb(
  receipt: ReceiptPayload
): Promise<{ ok: boolean; message: string }> {
  const nav = navigator as Navigator & {
    usb?: {
      requestDevice: (opts: { filters: Array<Record<string, unknown>> }) => Promise<{
        open: () => Promise<void>;
        selectConfiguration: (n: number) => Promise<void>;
        claimInterface: (n: number) => Promise<void>;
        transferOut: (endpoint: number, data: BufferSource) => Promise<void>;
        configuration?: {
          interfaces: Array<{
            interfaceNumber: number;
            alternate: {
              endpoints: Array<{ direction: string; endpointNumber: number }>;
            };
          }>;
        };
      }>;
    };
  };

  if (!nav.usb) {
    return {
      ok: false,
      message: "Browser tidak mendukung WebUSB. Menggunakan cetak struk standar.",
    };
  }

  try {
    const device = await nav.usb.requestDevice({ filters: [] });
    await device.open();
    if (!device.configuration) {
      await device.selectConfiguration(1);
    }
    const iface = device.configuration?.interfaces[0];
    if (!iface) throw new Error("Interface USB printer tidak ditemukan.");
    await device.claimInterface(iface.interfaceNumber);
    const outEndpoint = iface.alternate.endpoints.find(
      (ep) => ep.direction === "out"
    );
    if (!outEndpoint) throw new Error("Endpoint OUT USB printer tidak tersedia.");
    const buffer = buildEscPosBuffer(receipt);
    await device.transferOut(outEndpoint.endpointNumber, buffer as unknown as BufferSource);
    return { ok: true, message: "Struk berhasil dikirim ke printer thermal USB." };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? err.message
          : "Gagal terhubung ke printer WebUSB.",
    };
  }
}

export async function printViaWebBluetooth(
  receipt: ReceiptPayload
): Promise<{ ok: boolean; message: string }> {
  const nav = navigator as Navigator & {
    bluetooth?: {
      requestDevice: (opts: {
        acceptAllDevices?: boolean;
        optionalServices?: string[];
      }) => Promise<{
        gatt?: {
          connect: () => Promise<{
            getPrimaryServices: () => Promise<
              Array<{
                getCharacteristics: () => Promise<
                  Array<{
                    properties: { write?: boolean; writeWithoutResponse?: boolean };
                    writeValue: (data: BufferSource) => Promise<void>;
                  }>
                >;
              }>
            >;
          }>;
        };
      }>;
    };
  };

  if (!nav.bluetooth) {
    return {
      ok: false,
      message: "Browser tidak mendukung Web Bluetooth. Gunakan cetak browser.",
    };
  }

  try {
    const device = await nav.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: ["000018f0-0000-1000-8000-00805f9b34fb"],
    });
    const server = await device.gatt?.connect();
    if (!server) throw new Error("Gagal terhubung ke GATT Bluetooth printer.");
    const services = await server.getPrimaryServices();
    const payload = buildEscPosBuffer(receipt);

    for (const svc of services) {
      const chars = await svc.getCharacteristics();
      const writable = chars.find(
        (c) => c.properties.write || c.properties.writeWithoutResponse
      );
      if (writable) {
        // Chunk in 128-byte packets for BLE MTU compatibility
        for (let i = 0; i < payload.length; i += 128) {
          await writable.writeValue(payload.slice(i, i + 128) as unknown as BufferSource);
        }
        return {
          ok: true,
          message: "Struk berhasil dikirim ke printer thermal Bluetooth.",
        };
      }
    }
    throw new Error("Characteristic tulis BLE printer tidak ditemukan.");
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? err.message
          : "Gagal terhubung ke printer Bluetooth.",
    };
  }
}
