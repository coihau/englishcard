# English Card – 1000 từ vựng A1–A2

Ứng dụng thẻ từ vựng chạy hoàn toàn trên trình duyệt (web tĩnh, không cần máy chủ), tối ưu cho iPhone và iPad.

- **1000 từ** trong 19 chủ đề, lấy từ tài liệu “Tổng hợp 1000 từ vựng tiếng Anh A1 A2”, có phiên âm, nghĩa tiếng Việt, câu ví dụ và bản dịch.
- **Học thẻ** lật/vuốt, học từ mới có bước **viết lại từ** sau mỗi thẻ, với lặp lại ngắt quãng (6 hộp Leitner: 1, 2, 4, 7, 15, 30 ngày).
- **Luyện tập**: trắc nghiệm Anh → Việt, Việt → Anh, nghe chọn nghĩa, gõ từ, **trò chơi ghép từ** (5 từ/lượt, tiếng Việt bên trái, tiếng Anh bên phải).
- **Sổ từ sai**: tự ghi lại từ trả lời sai; từ đúng 2 lần liên tiếp được đánh dấu, chỉ xóa khỏi sổ khi bạn đồng ý.
- **Phát âm** bằng giọng đọc có sẵn của iOS (Anh–Mỹ / Anh–Anh).
- **Lưu tiến độ** trong `localStorage`; **Xuất/Nhập** file JSON (hoặc sao chép mã) để chuyển sang máy khác, có chế độ gộp.
- **Chạy offline** (PWA): trên Safari bấm Chia sẻ → *Thêm vào MH chính*.

## Chạy thử trên máy

```bash
python3 -m http.server 8000
# mở http://localhost:8000
```

## Cấu trúc

| File | Nội dung |
| --- | --- |
| `index.html` | Khung trang |
| `css/style.css` | Giao diện (iPhone, iPad, chế độ tối) |
| `js/words.js` | Dữ liệu từ vựng |
| `js/app.js` | Toàn bộ logic ứng dụng |
| `sw.js` | Service worker cho chế độ offline (đổi `VERSION` khi cập nhật) |

ID tiến độ của mỗi từ là số thứ tự (STT) trong danh sách, nên khi sửa nghĩa hay ví dụ thì tiến độ cũ vẫn được giữ.
