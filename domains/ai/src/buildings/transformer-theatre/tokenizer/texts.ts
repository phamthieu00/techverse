/** Texts for the tokenizer workshop, written for it. The Vietnamese texts say the same as the English ones. */

export type TextId = 'english' | 'vietnamese' | 'code';
export const TEXT_IDS: readonly TextId[] = ['english', 'vietnamese', 'code'];

/** What a tokenizer may be trained on. */
export const TRAINING: Record<TextId, string> = {
  english: `The theatre opens its doors at seven o'clock. Before that, the crew walks across the empty stage and checks every lamp, every rope and every chair. The old curtain is heavy, so two people have to pull it together. When the light goes down, the people in the hall stop talking, and the first actor walks into the middle of the stage.

Tonight the play tells the story of a small boat and the people who built it. They worked through the winter, and in the spring they carried the boat down to the river. The water was high and the wind was strong, but the boat stayed on top of the waves. The people on the shore sang until it was out of sight.

After the play the crew cleans the hall. The chairs go back to their places, the lamps are switched off one after another, and the tickets of the next evening are put in order. Tickets can be changed until the day before the play. Whoever has lost a ticket can ask at the small window next to the door, and the people there will look for the order.

On Sunday the theatre shows the same play twice, once in the afternoon for the children and once in the evening. The children may come on the stage after the play, touch the boat and ask the actors how the wind is made. The wind is made by a large fan behind the curtain, and the waves are made by a long blue cloth that two people move up and down.

The crew is small. One person looks after the light, one after the sound, and one sits behind the stage with the book of the play and whispers the next word when an actor forgets it. In summer the crew travels with the boat, the curtain and forty chairs to the villages along the river. The people bring bread, tea and warm coats, and the children sit in the first row.

If you want to order tickets, write the number of the row and the number of people, and the window will answer before the evening. An order that nobody has paid for is cancelled after two days. A ticket for the balcony costs less than a ticket for the hall, but the stage looks small from there, and in winter it is the warmest place in the house.`,

  vietnamese: `Nhà hát mở cửa lúc bảy giờ. Trước đó, cả đội đi một vòng sân khấu trống và kiểm tra từng ngọn đèn, từng sợi dây và từng chiếc ghế. Tấm màn cũ rất nặng nên phải có hai người cùng kéo. Khi ánh đèn tắt dần, mọi người trong khán phòng thôi nói chuyện, và diễn viên đầu tiên bước ra giữa sân khấu.

Tối nay vở kịch kể chuyện một con thuyền nhỏ và những người đã đóng nó. Họ làm việc suốt mùa đông, rồi mùa xuân tới họ khiêng con thuyền xuống sông. Nước lớn và gió mạnh, nhưng con thuyền vẫn nổi trên những con sóng. Những người trên bờ hát mãi cho tới khi không còn nhìn thấy nó nữa.

Sau vở kịch, cả đội dọn dẹp khán phòng. Ghế được xếp về chỗ cũ, đèn được tắt từng ngọn một, và vé của tối hôm sau được xếp theo thứ tự. Vé có thể đổi cho tới trước ngày diễn một ngày. Ai làm mất vé có thể hỏi ở ô cửa nhỏ cạnh cửa chính, và người ở đó sẽ tìm lại đơn đặt vé.

Chủ nhật nhà hát diễn cùng một vở kịch hai lần, một lần buổi chiều cho trẻ em và một lần buổi tối. Sau vở kịch, trẻ em được lên sân khấu, sờ vào con thuyền và hỏi các diễn viên xem gió được làm ra như thế nào. Gió do một chiếc quạt lớn sau tấm màn thổi ra, còn sóng là một tấm vải xanh dài do hai người nâng lên hạ xuống.

Đội chỉ có ít người. Một người lo ánh sáng, một người lo âm thanh, và một người ngồi sau sân khấu với quyển kịch bản, nhắc khẽ lời tiếp theo khi diễn viên quên. Mùa hè, cả đội mang theo con thuyền, tấm màn và bốn mươi chiếc ghế tới các làng dọc bờ sông. Mọi người mang theo bánh mì, trà và áo ấm, còn trẻ em ngồi ở hàng đầu tiên.

Nếu muốn đặt vé, bạn hãy viết số hàng và số người, ô cửa bán vé sẽ trả lời trước buổi tối. Đơn đặt vé chưa trả tiền sẽ bị huỷ sau hai ngày. Vé trên ban công rẻ hơn vé trong khán phòng, nhưng nhìn từ đó sân khấu trông rất nhỏ, và vào mùa đông đó là chỗ ấm nhất trong nhà hát.`,

  code: `export const PRICES: Record<Zone, number> = {
  stalls: 120000,
  circle: 95000,
  balcony: 60000,
};

export const PLAYS = [20260104, 20260111, 20260118, 20260125, 20480601];

export function totalPrice(order: Order): number {
  let total = 0;
  for (const ticket of order.tickets) {
    total += ticket.price;
  }
  return total;
}

export function findOrder(orders: Order[], id: string): Order | undefined {
  for (const order of orders) {
    if (order.id === id) {
      return order;
    }
  }
  return undefined;
}

export function freeSeats(hall: Hall, orders: Order[]): Seat[] {
  const taken = new Set<string>();
  for (const order of orders) {
    for (const ticket of order.tickets) {
      taken.add(ticket.seat.id);
    }
  }
  return hall.seats.filter((seat) => !taken.has(seat.id));
}

export function cancelTicket(order: Order, seat: Seat): Order {
  const tickets = order.tickets.filter((ticket) => ticket.seat.id !== seat.id);
  if (tickets.length === order.tickets.length) {
    return order;
  }
  return { ...order, tickets, changed: 20260114 };
}

export function printOrder(order: Order): string {
  const lines = order.tickets.map((ticket) => {
    return ticket.seat.row + ' ' + ticket.seat.number + ' ' + ticket.price;
  });
  return lines.join('\\n');
}

export function nextPlay(plays: Play[], today: number): Play | undefined {
  const open = plays.filter((play) => play.date >= today);
  return open.sort((a, b) => a.date - b.date)[0];
}

export function addTicket(order: Order, seat: Seat): Order {
  const price = PRICES[seat.zone];
  const ticket = { seat, price };
  return { ...order, tickets: [...order.tickets, ticket] };
}`,
};

/** What the finished tokenizer is measured on. None of it is in the training texts. */
export const MEASURED: Record<TextId, string> = {
  english: `The evening play starts at eight. Your order 20480617 holds 3 tickets for row 12. If you have lost them, ask the crew at the window next to the stage door. The doors open one hour before the play, and the old hall is cold in winter, so bring a warm coat.`,

  vietnamese: `Vở kịch buổi tối bắt đầu lúc tám giờ. Đơn đặt vé 20480617 của bạn có 3 vé ở hàng 12. Nếu làm mất vé, bạn hãy hỏi cả đội ở ô cửa cạnh cửa sân khấu. Cửa mở trước vở kịch một tiếng, và khán phòng cũ rất lạnh vào mùa đông, nên hãy mang theo áo ấm.`,

  code: `export function changeSeat(order: Order, from: string, seat: Seat): Order {
  const tickets = order.tickets.map((ticket) => {
    if (ticket.seat.id !== from) {
      return ticket;
    }
    return { ...ticket, seat };
  });
  return { ...order, tickets, changed: 20480617 };
}`,
};
