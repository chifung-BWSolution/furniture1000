import { bridge, contactSalutation, dayPeriod, installSpanDays, isPpProject, managerLine, phoneHash, piecesForDelivery, prepare, reminderText, send, type Delivery, type Order } from "./reminder.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function assertEquals<T>(actual: T, expected: T, message = "Assertion failed") {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${message}: expected ${e}, got ${a}`);
}

Deno.test("reminderText formats delivery, handling instructions, and confirmed installer slot", () => {
  const text = reminderText(
    {
      delivery_day: "2026-12-16",
      delivery_from: "14:00:00",
      delivery_to: "17:00:00",
      installer_day: "2026-12-17",
      installer_from: "10:00:00",
      installer_to: "13:00:00",
    },
    true,
    { contactName: "梁小姐", projectCode: "BWF-OB26-231", pieces: 7, installDays: 1, managerName: "Luca Shen", managerPhone: "9123 4567" },
    new Date("2026-12-15T02:00:00Z"),
  );
  assert(text.startsWith("梁小姐，你好！我哋係 BW，提提你送貨同安裝（BWF-OB26-231）：\n\n"), "Missing BW greeting");
  assert(text.includes("送貨：聽日（12 月 16 日 下午）送到，大約 7 件。"), "Missing delivery slot and waybill count");
  assert(text.includes("收貨時對一對件數同檢查外箱，如果有缺件或者損壞，請即場同送貨員講，並影相回覆我哋。"), "Missing inspection instructions");
  assert(text.includes("貨請保留原包裝，放近安裝位置，等安裝師傅嚟到先拆箱。"), "Missing packaging instructions");
  assert(text.includes("安裝：安裝師傅 12 月 17 日 上午/下午到，預計大約要 1 日。"), "Missing installer slot");
  assert(text.includes("做完之後，我哋會執拾並帶走所有包裝垃圾。"), "Missing cleanup line");
  assert(text.includes("專責項目經理：Luca Shen 9123 4567"), "Missing project manager");
  assert(text.includes("如果要改安排或者有問題，回覆呢個訊息就得。多謝！"), "Missing closing");
  assert(text.includes("多謝！\n\n想睇多啲或者最新產品目錄，歡迎瀏覽：\n\nwww.bwoffice.asia"), "Catalogue link should be its own paragraph");
  assert(!text.includes("14:00"), "Clock time should be morning or afternoon");
});

Deno.test("reminderText states TBD when installation is needed without installer_day", () => {
  const text = reminderText(
    {
      delivery_day: "2026-12-16",
      delivery_from: null,
      delivery_to: null,
      installer_day: null,
      installer_from: null,
      installer_to: null,
    },
    true,
    { contactName: "Anita Tong", projectCode: "BWF-NGO26-113", pieces: null, installDays: null },
    new Date("2026-12-15T02:00:00Z"),
  );
  assert(text.startsWith("Anita Tong 先生／小姐，你好！我哋係 BW，提提你送貨同安裝（BWF-NGO26-113）："), "Unknown gender keeps both titles");
  assert(text.includes("送貨：聽日（12 月 16 日）送到。"), "Missing delivery day without invented piece count");
  assert(!text.includes("大約 "), "Missing waybill count must be omitted");
  assert(text.includes("貨請保留原包裝，放近安裝位置，等安裝師傅嚟到先拆箱。"), "Missing packaging instructions");
  assert(text.includes("安裝：安裝師傅幾時到，稍後再同你確認。"), "Missing TBD installer notice");
});

Deno.test("reminderText omits installer instructions when delivery-only", () => {
  const text = reminderText(
    {
      delivery_day: "2026-12-16",
      delivery_from: "09:00:00",
      delivery_to: "12:00:00",
      installer_day: null,
      installer_from: null,
      installer_to: null,
    },
    false,
    { contactName: "葉生", projectCode: "BWF-NGO26-091", pieces: 4, installDays: null },
    new Date("2026-12-15T02:00:00Z"),
  );
  assert(text.includes("葉生，你好！我哋係 BW，提提你送貨（BWF-NGO26-091）："), "Cantonese 生 is already a title");
  assert(text.includes("聽日（12 月 16 日 上午）送到，大約 4 件。"), "Morning window and waybill count");
  assert(!text.includes("等安裝師傅嚟到先拆箱"), "Should not include installer unboxing line");
  assert(!text.includes("安裝："), "Should not mention installation");
});

Deno.test("waybill piece count ignores order quantity and ambiguous shipments", () => {
  assertEquals(dayPeriod("14:00:00", "17:00:00"), "下午");
  assertEquals(dayPeriod("10:00:00", "13:00:00"), "上午/下午");
  assertEquals(contactSalutation("Mr.Ramsey Lam"), "Mr.Ramsey Lam");
  assertEquals(managerLine("Luca Shen", "9123 4567"), "專責項目經理：Luca Shen 9123 4567");
  assertEquals(isPpProject("BWF-PP26-048"), true);
  assertEquals(isPpProject("BWF-OB26-231"), false);
  assertEquals(isPpProject("BWF-NGO26-113"), false);
  assertEquals(installSpanDays("2026-12-16", "2026-12-17"), 2);
  assertEquals(piecesForDelivery([{ service_date: "2026-11-26", description: "骆克道353号台 7" }], "2026-12-10"), null);
  assertEquals(piecesForDelivery([{ service_date: "2026-12-10", description: "骆克道353号台 7" }], "2026-12-10"), 7);
  assertEquals(piecesForDelivery([
    { service_date: "2026-11-08", description: "九龙邮政大厦台 17" },
    { service_date: "2026-11-09", description: "九龙邮政大厦柜 3" },
  ], "2026-11-08"), 17);
  assertEquals(piecesForDelivery([
    { service_date: "2026-11-08", description: "九龙邮政大厦台 17" },
    { service_date: "2026-11-09", description: "九龙邮政大厦柜 3" },
  ], "2026-11-20"), null);
});

Deno.test("prepare validates PMS order state and international/local phone hashes", async () => {
  const hash852 = await phoneHash("85290001234");
  const baseDelivery: Delivery = {
    order_id: "11111111-1111-1111-1111-111111111111",
    customer_id: "22222222-2222-2222-2222-222222222222",
    phone_field: "phone_number_a",
    country_code: "852",
    phone_hash: hash852,
    delivery_day: "2026-12-16",
    delivery_from: "14:00:00",
    delivery_to: "17:00:00",
    installer_day: "2026-12-17",
    installer_from: "10:00:00",
    installer_to: "13:00:00",
    revision: "33333333-3333-3333-3333-333333333333",
  };
  const baseOrder: Order = {
    site_arrival_date_est: "2026-12-16T00:00:00Z",
    site_arrival_date: null,
    complete_installation_date: null,
    complete_installation_date_est: "2026-12-17",
    o_order_status: "Upcoming Deliveries",
    o_delivery_target: "Client",
    installer_needed: true,
    project: {
      status: "Work In Progress",
      project_code: "FDS-2026-001",
      p2_code: "BWF2627LS-060",
      customer: {
        customer_name: "梁小姐",
        id: "22222222-2222-2222-2222-222222222222",
        status: "Active",
        phone_number_a: "+852 9000-1234",
      },
    },
  };

  // International format
  const intl = await prepare(baseDelivery, baseOrder);
  assert(intl !== null && intl.digits === "85290001234", "Expected international phone match");
  const pp = await prepare(baseDelivery, {
    ...baseOrder,
    project: { ...baseOrder.project, project_code: "BWF-PP26-048" },
  });
  assertEquals(pp, null, "PP projects must not be notified");

  // Local format matching country_code + local
  const localOrder: Order = {
    ...baseOrder,
    project: {
      ...baseOrder.project,
      customer: { ...baseOrder.project.customer, phone_number_a: "9000 1234" },
    },
  };
  const local = await prepare(baseDelivery, localOrder);
  assert(local !== null && local.digits === "85290001234", "Expected local phone match with country_code");

  // Rejection cases
  const wrongHash = await prepare({ ...baseDelivery, phone_hash: await phoneHash("85299999999") }, baseOrder);
  assertEquals(wrongHash, null, "Should reject mismatched phone_hash");

  const wrongStatus = await prepare(baseDelivery, { ...baseOrder, o_order_status: "Completed" });
  assertEquals(wrongStatus, null, "Should reject non-Upcoming Deliveries");

  const wrongTarget = await prepare(baseDelivery, { ...baseOrder, o_delivery_target: "Warehouse" });
  assertEquals(wrongTarget, null, "Should reject non-Client delivery target");

  const alreadyArrived = await prepare(baseDelivery, { ...baseOrder, site_arrival_date: "2026-12-15" });
  assertEquals(alreadyArrived, null, "Should reject already arrived order");

  const alreadyInstalled = await prepare(baseDelivery, { ...baseOrder, complete_installation_date: "2026-12-15" });
  assertEquals(alreadyInstalled, null, "Should reject already installed order");

  const rescheduled = await prepare(baseDelivery, { ...baseOrder, site_arrival_date_est: "2026-12-18" });
  assertEquals(rescheduled, null, "Should reject rescheduled delivery_day");

  const closedProject = await prepare(baseDelivery, {
    ...baseOrder,
    project: { ...baseOrder.project, status: "Completed" },
  });
  assertEquals(closedProject, null, "Should reject non-Work In Progress project");

  const inactiveCustomer = await prepare(baseDelivery, {
    ...baseOrder,
    project: {
      ...baseOrder.project,
      customer: { ...baseOrder.project.customer, status: "Inactive" },
    },
  });
  assertEquals(inactiveCustomer, null, "Should reject non-Active customer");

  const conflictingInstaller = await prepare(baseDelivery, { ...baseOrder, installer_needed: false });
  assertEquals(conflictingInstaller, null, "Should reject installer_needed=false when installer_day is set");
});

Deno.test("send and bridge handle WA-Bridge responses and input validation", async () => {
  // Valid send request & 200 ok
  let capturedUrl = "";
  let capturedInit: RequestInit | undefined;
  const okFetch: typeof fetch = async (input, init) => {
    capturedUrl = String(input);
    capturedInit = init;
    return Response.json({ ok: true, messageId: " WA-MSG-1 " }, { status: 200 });
  };
  const sent = await send("https://bridge.example.com", "secret-key", "85290001234", "  Hello  ", okFetch);
  assertEquals(capturedUrl, "https://bridge.example.com/v1/accounts/fds/send");
  assertEquals(capturedInit?.method, "POST");
  assertEquals(capturedInit?.redirect, "error");
  assertEquals((capturedInit?.headers as Record<string, string>)["x-api-key"], "secret-key");
  assertEquals(JSON.parse(String(capturedInit?.body)), {
    groupJid: "85290001234@s.whatsapp.net",
    text: "Hello",
  });
  assertEquals(sent, { status: "sent", http_status: 200, message_id: "WA-MSG-1" });

  // 200 without messageId -> unknown
  const noIdFetch: typeof fetch = async () => Response.json({ ok: true, messageId: "  " }, { status: 200 });
  assertEquals(await send("https://bridge.example.com", "k", "85290001234", "hi", noIdFetch), {
    status: "unknown",
    http_status: 200,
  });

  // 503 WhatsApp not connected -> offline
  const offlineFetch: typeof fetch = async () =>
    Response.json({ error: "WhatsApp not connected" }, { status: 503 });
  assertEquals(await send("https://bridge.example.com", "k", "85290001234", "hi", offlineFetch), {
    status: "offline",
    http_status: 503,
  });

  // 502 / other 503 / thrown error -> unknown
  const badGatewayFetch: typeof fetch = async () => new Response("bad gateway", { status: 502 });
  assertEquals(await send("https://bridge.example.com", "k", "85290001234", "hi", badGatewayFetch), {
    status: "unknown",
    http_status: 502,
  });
  const other503Fetch: typeof fetch = async () => Response.json({ error: "busy" }, { status: 503 });
  assertEquals(await send("https://bridge.example.com", "k", "85290001234", "hi", other503Fetch), {
    status: "unknown",
    http_status: 503,
  });
  const throwFetch: typeof fetch = async () => {
    throw new Error("timeout");
  };
  assertEquals(await send("https://bridge.example.com", "k", "85290001234", "hi", throwFetch), {
    status: "unknown",
    http_status: null,
  });

  // 400, 401, 403, 404 -> blocked
  for (const code of [400, 401, 403, 404]) {
    const blockedFetch: typeof fetch = async () => new Response("err", { status: code });
    assertEquals(await bridge("https://bridge.example.com", "k", {}, blockedFetch), {
      status: "blocked",
      http_status: code,
    });
  }

  // Client-side validation rejects without calling fetch
  let called = false;
  const neverFetch: typeof fetch = async () => {
    called = true;
    return new Response("unexpected", { status: 500 });
  };
  assertEquals(await send("http://bridge.example.com", "k", "85290001234", "hi", neverFetch), {
    status: "blocked",
    http_status: null,
  });
  assertEquals(await send("https://bridge.example.com", "k", "12345", "hi", neverFetch), {
    status: "blocked",
    http_status: null,
  });
  assertEquals(await send("https://bridge.example.com", "k", "85290001234", "   ", neverFetch), {
    status: "blocked",
    http_status: null,
  });
  assertEquals(await send("https://bridge.example.com", "k", "85290001234", "a".repeat(4001), neverFetch), {
    status: "blocked",
    http_status: null,
  });
  assert(!called, "fetch must not be called when validation fails");
});
