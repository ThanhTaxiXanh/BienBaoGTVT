# Biển báo giao thông Việt Nam – tải SVG + mô tả

**Tải nhanh:** [bien-bao-giao-thong-viet-nam.zip](https://github.com/ThanhTaxiXanh/BienBaoGTVT/releases/latest/download/bien-bao-giao-thong-viet-nam.zip)
(461 SVG + JSON + CSV, dựng sẵn bằng GitHub Actions ở
[Releases](https://github.com/ThanhTaxiXanh/BienBaoGTVT/releases)).

Trang web tĩnh (không cần bước build) lấy toàn bộ hình ảnh biển báo giao thông
Việt Nam dạng **SVG** từ thể loại
[Category:SVG road signs in Vietnam](https://commons.wikimedia.org/wiki/Category:SVG_road_signs_in_Vietnam)
trên Wikimedia Commons, kèm mô tả tiếng Việt / tiếng Anh.

## Cách dùng

1. Mở trang (bấm **Run**).
2. Chờ thanh trạng thái báo đã lấy xong danh sách và mô tả.
3. Bấm **Tải ZIP (SVG + JSON + CSV)**. Bảng chia sẻ của iOS hiện ra — chọn
   **Lưu vào Tệp**. Nếu trình duyệt tải trực tiếp thì tệp ZIP sẽ nằm trong
   thư mục Tải về.

Ngoài ZIP, có thể tải riêng `JSON`, `CSV` và danh sách liên kết tải trực tiếp.

## Nội dung tệp ZIP

```
svg/                                   toàn bộ ảnh .svg
bien-bao-giao-thong-viet-nam.json       mô tả dạng JSON
bien-bao-giao-thong-viet-nam.csv        mô tả dạng CSV (UTF-8, có BOM)
lien-ket-svg-viet-nam.txt               danh sách liên kết tải trực tiếp
README.txt                              ghi chú + giấy phép
```

## Các trường dữ liệu

| Trường | Ý nghĩa |
| --- | --- |
| `stt` | số thứ tự |
| `ma_bien` | mã biển (P.126, W225, I408a…) |
| `ma_qcvn` | bản QCVN ghi trong tên tệp (nếu có) |
| `ten_tieng_viet` | tên/mô tả tiếng Việt |
| `ten_tieng_anh` | tên/mô tả tiếng Anh |
| `nhom` | nhóm biển (cấm, nguy hiểm, hiệu lệnh, chỉ dẫn, phụ…) |
| `the_loai_commons` | thể loại gốc trên Commons |
| `mo_ta_goc` | nguyên văn phần mô tả trên Commons |
| `ten_tep` | tên tệp SVG |
| `duong_dan_trong_zip` | đường dẫn trong ZIP |
| `trang_commons` | trang mô tả trên Commons |
| `url_svg` | URL tải trực tiếp |
| `giay_phep` | giấy phép của tệp |
| `tac_gia` | tác giả |
| `ngay` | ngày tạo tệp |
| `kich_thuoc_byte` | kích thước tệp |
| `loi` | lỗi tải (nếu có) |

## Lưu ý

- Mỗi tệp có giấy phép riêng (CC BY-SA 4.0, CC BY 4.0, PD Vietnam
  Government…), cần giữ ghi công tác giả khi dùng lại.
- Mô tả lấy từ trường `ImageDescription` của Commons; một số biển chỉ có mô tả
  tiếng Việt hoặc tiếng Anh nên trường còn lại sẽ trống.
- Toàn bộ việc tải SVG diễn ra trong trình duyệt; nếu trình duyệt chặn
  `upload.wikimedia.org` thì dùng nút `Danh sách liên kết` để tải từng tệp.
