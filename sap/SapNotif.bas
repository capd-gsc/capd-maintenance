Attribute VB_Name = "SapNotif"
Option Explicit
'==============================================================================
' SapNotif : รับใบแจ้งซ่อมจากปุ่ม "แจ้งใน SAP" ในเว็บซ่อมบำรุง แล้วกรอกใน SAP ให้
'   ใช้แบบเดียวกับ FGFind ของเว็บคลัง RM/FG และอยู่ในไฟล์ Excel เดียวกันได้ (ปุ่มลัดไม่ซ้ำกัน)
'
'   ติดตั้ง
'   1. VBA editor (Alt+F11) > File > Import File... > SapNotif.bas
'   2. ใน ThisWorkbook > Workbook_Open เพิ่มบรรทัด:   Call SapNotif.SapNotif_Setup
'
'   ใช้งาน
'   - กด "แจ้งใน SAP" หรือ "แจ้งใน SAP ทั้งหมด" ในเว็บ
'   - แล้วคลิกปุ่มด้านบนของชีต SAP_Notif ตามลำดับ (หรือใช้ปุ่มลัดในวงเล็บ)
'     1 รับจากเว็บ (Ctrl+Shift+M)            : รับรายการเข้าชีต (คอลัมน์ "แจ้ง" = Y คือจะแจ้ง)
'     2 กรอกใบถัดไปใน SAP (Ctrl+Shift+N)     : ตรวจแล้วกด Save เอง > กดซ้ำ จะเก็บเลขที่แล้วกรอกใบต่อไป
'     3 คัดลอกเลขที่กลับเว็บ (Ctrl+Shift+B)   : กลับไปวาง (Ctrl+V) ในเว็บ หน้า แจ้ง SAP / K2
'   สคริปต์ไม่กด Save ให้ทุกกรณี
'
'   ยังไม่ได้ใส่สคริปต์ SAP (SAP_READY = False) : ลองได้ทุกขั้น โดยไม่แตะ SAP
'==============================================================================

Private Const SAP_READY As Boolean = False   ' True เมื่อใส่สคริปต์ใน SAP_FillNotif แล้ว
Private Const OUT_SHEET As String = "SAP_Notif"
Private Const BT1 As String = "1  รับจากเว็บ"
Private Const BT2 As String = "2  กรอกใบถัดไปใน SAP"
Private Const BT3 As String = "3  คัดลอกเลขที่กลับเว็บ"
Private Const ST_WAIT As String = "กรอกแล้ว รอ Save"
Private Const ST_DONE As String = "แจ้งแล้ว"
Private Const ST_BACK As String = "คัดลอกเลขที่กลับเว็บแล้ว"

' คอลัมน์ในชีต
Private Const C_ID As Long = 1        ' เลขใบงานในเว็บ
Private Const C_NO As Long = 2        ' เลขที่ SAP
Private Const C_PICK As Long = 3      ' Y = จะแจ้ง
Private Const C_ST As Long = 4        ' สถานะ
Private Const C_UNIT As Long = 5      ' หน่วยซ่อม
Private Const C_TITLE As Long = 6     ' หัวข้อ ไม่เกิน 40 ตัวอักษร
Private Const C_MACH As Long = 7      ' เลขเครื่อง
Private Const C_NAME As Long = 8      ' ชื่อเครื่อง
Private Const C_SERIAL As Long = 9    ' Serial Number
Private Const C_LOC As Long = 10      ' สถานที่
Private Const C_SYM As Long = 11      ' อาการ
Private Const C_FIX As Long = 12      ' แก้ไขเบื้องต้น
Private Const C_URG As Long = 13      ' ความเร่งด่วน
Private Const C_DOWN As Long = 14     ' X = เครื่องหยุด
Private Const C_DDATE As Long = 15    ' วันที่หยุด dd.mm.yyyy
Private Const C_DTIME As Long = 16    ' เวลาหยุด hh:mm
Private Const C_BY As Long = 17       ' ผู้แจ้ง
Private Const C_RDATE As Long = 18    ' วันที่แจ้ง dd.mm.yyyy
Private Const C_RTIME As Long = 19    ' เวลาแจ้ง hh:mm

Private m_ses As Object

Public Sub SapNotif_Setup()
    Application.OnKey "^+M", "SapNotif.SapNotif_FromClipboard"   ' Ctrl+Shift+M
    Application.OnKey "^+N", "SapNotif.SapNotif_Next"            ' Ctrl+Shift+N
    Application.OnKey "^+B", "SapNotif.SapNotif_CopyBack"        ' Ctrl+Shift+B
    On Error Resume Next                                         ' ไฟล์ที่ล็อกโครงสร้างไว้: ยังใช้ปุ่มลัดได้
    ShowSheet OutSheet(False), False
End Sub

Private Function ReadClip() As String
    Dim d As Object
    On Error Resume Next
    Set d = GetObject("new:{1C3B4210-F441-11CE-B9EA-00AA006B1A69}")
    d.GetFromClipboard
    ReadClip = d.GetText
End Function

'================ Ctrl+Shift+M : รับรายการจากเว็บ ================
' clipboard จากเว็บ
'   SAPNOTI_BATCH <tab> RMT <tab> จำนวนใบ
'   บรรทัดละใบ 17 ช่อง : เลขใบงาน, หน่วยซ่อม, หัวข้อ, ... , เวลาแจ้ง, เลขที่ใบแจ้ง (ว่าง)
Public Sub SapNotif_FromClipboard()
    Dim ls As Variant, t As Variant, ws As Worksheet, i As Long, j As Long, r As Long, n As Long
    ls = Split(Replace(ReadClip(), vbCr, ""), vbLf)
    If UBound(ls) < 1 Then GoTo NotFound
    If Left(ls(0), 13) <> "SAPNOTI_BATCH" Then GoTo NotFound
    Set ws = FindSheet()
    If Not ws Is Nothing Then
        ShowSheet ws, True
        n = Unsent(ws)
        If n > 0 Then
            If MsgBox("ในชีต " & OUT_SHEET & " มี " & n & " ใบที่กรอกหรือได้เลขที่แล้ว แต่ยังไม่ได้คัดลอกเลขที่กลับเว็บ" & vbCrLf & _
                      "รับรายการใหม่ทับเลยไหม? (ถ้ายัง ให้กด No แล้วกดปุ่ม 3 ก่อน)", vbYesNo + vbExclamation + vbDefaultButton2, OUT_SHEET) <> vbYes Then Exit Sub
        End If
    End If
    Set ws = OutSheet(True)
    r = 3: n = 0
    For i = 1 To UBound(ls)
        t = Split(ls(i), vbTab)
        If UBound(t) >= 15 Then
            ws.Cells(r, C_ID).Value = Trim(t(0))
            ws.Cells(r, C_PICK).Value = "Y"
            For j = 1 To 15
                ws.Cells(r, C_UNIT + j - 1).Value = Trim(t(j))
            Next
            r = r + 1: n = n + 1
        End If
    Next
    ws.Range("A1").Value = "แจ้งซ่อมจากเว็บ " & n & " ใบ - รับเมื่อ " & Format(Now, "dd/mm/yyyy hh:nn") & IIf(SAP_READY, "", "  -  โหมดทดลอง: ยังไม่กรอกใน SAP")
    ws.Range("A2:S" & r).Columns.AutoFit            ' ไม่นับข้อความยาวในแถว 1
    ws.Columns(C_ID).ColumnWidth = 16
    ws.Columns(C_NO).ColumnWidth = 14
    ws.Columns(C_ST).ColumnWidth = 26
    ws.Columns(C_SYM).ColumnWidth = 40
    ws.Columns(C_FIX).ColumnWidth = 30
    ShowSheet ws, True
    ws.Range("A3").Select
    MsgBox "รับแล้ว " & n & " ใบ" & vbCrLf & "ใบที่ยังไม่แจ้ง ให้ลบ Y ในคอลัมน์ ""แจ้ง""" & vbCrLf & _
           "แล้วกดปุ่ม 2 เพื่อกรอกใบแรกใน SAP", vbInformation, OUT_SHEET
    Exit Sub
NotFound:
    MsgBox "ไม่พบข้อมูลจากเว็บซ่อมบำรุง" & vbCrLf & "กดปุ่ม ""แจ้งใน SAP"" ในหน้า แจ้ง SAP / K2 ก่อน แล้วกดปุ่ม 1", vbExclamation, OUT_SHEET
End Sub

'================ Ctrl+Shift+N : เก็บเลขที่ของใบก่อนหน้า แล้วกรอกใบถัดไป ================
Public Sub SapNotif_Next()
    Dim ws As Worksheet, r As Long, sNo As String, sSys As String
    Set ws = FindSheet()
    If ws Is Nothing Then MsgBox "ยังไม่มีรายการ กดปุ่ม ""แจ้งใน SAP"" ในเว็บ แล้วกดปุ่ม 1 ก่อน", vbExclamation, OUT_SHEET: Exit Sub
    ShowSheet ws, True
    If SAP_READY Then
        If Not Attach() Then Exit Sub
        sSys = "SAP " & m_ses.Info.SystemName & " / Client " & m_ses.Info.Client
    Else
        sSys = "โหมดทดลอง (ไม่แตะ SAP)"
    End If

    r = FindRow(ws, True)
    If r > 0 Then                                   ' ใบที่กรอกไว้ ต้องได้เลขที่ก่อนไปใบถัดไป
        If SAP_READY Then sNo = SAP_ReadNumber()
        If sNo <> "" Then If NoUsed(ws, sNo, r) Then sNo = ""
        sNo = Trim(InputBox("ใบ " & ws.Cells(r, C_ID).Value & "  " & ws.Cells(r, C_TITLE).Value & vbCrLf & vbCrLf & _
                       "ตรวจเลขที่ใบแจ้งให้ตรงกับที่ SAP แสดง แล้วกด OK" & vbCrLf & "ถ้ายังไม่ได้ Save ใน SAP ให้กด Cancel" & vbCrLf & "(ถ้าจะกรอกใบนี้ใหม่ กด Cancel แล้วลบข้อความในช่อง สถานะ)", OUT_SHEET, sNo))
        If sNo = "" Then Exit Sub
        If Not GoodNo(sNo) Then MsgBox "เลขที่ไม่ถูกต้อง: " & sNo, vbExclamation, OUT_SHEET: Exit Sub
        If NoUsed(ws, sNo, r) Then MsgBox "เลขที่ " & sNo & " ใช้กับใบอื่นในชีตนี้แล้ว", vbExclamation, OUT_SHEET: Exit Sub
        ws.Cells(r, C_NO).Value = sNo
        SetSt ws, r, ST_DONE, 1
    End If

    r = FindRow(ws, False)
    If r = 0 Then MsgBox "ไม่มีใบที่รอแจ้งแล้ว" & vbCrLf & "กดปุ่ม 3 เพื่อคัดลอกเลขที่ไปวางในเว็บ", vbInformation, OUT_SHEET: Exit Sub
    ws.Cells(r, C_ID).Select
    If MsgBox("กรอกใบนี้ใน SAP?" & vbCrLf & sSys & vbCrLf & vbCrLf & ws.Cells(r, C_ID).Value & vbCrLf & ws.Cells(r, C_TITLE).Value & vbCrLf & _
              "ความเร่งด่วน " & ws.Cells(r, C_URG).Value & IIf(ws.Cells(r, C_DOWN).Value = "X", " - เครื่องหยุด " & ws.Cells(r, C_DDATE).Value & " " & ws.Cells(r, C_DTIME).Value, "") & _
              vbCrLf & vbCrLf & "(สคริปต์จะไม่กด Save ให้)", vbYesNo + vbQuestion, OUT_SHEET) <> vbYes Then Exit Sub
    If Not SAP_READY Then
        SetSt ws, r, ST_WAIT, 2
        MsgBox "โหมดทดลอง: ถือว่ากรอกแล้ว" & vbCrLf & "กดปุ่ม 2 อีกครั้ง แล้วใส่เลขสมมติเพื่อลองขั้นต่อไป", vbInformation, OUT_SHEET
        Exit Sub
    End If
    On Error GoTo Failed
    SAP_FillNotif ws, r
    SetSt ws, r, ST_WAIT, 2
    On Error Resume Next
    AppActivate m_ses.ActiveWindow.Text             ' ตรวจ แล้วกด Save เอง
    Exit Sub
Failed:
    SetSt ws, r, "กรอกไม่สำเร็จ: " & Err.Description, 3
    MsgBox "กรอกใน SAP ไม่สำเร็จ: " & Err.Description & vbCrLf & "ออกจากหน้านั้นใน SAP โดยไม่ Save ก่อนลองใหม่", vbExclamation, OUT_SHEET
End Sub

'================ Ctrl+Shift+B : คัดลอกเลขที่กลับไปวางในเว็บ ================
Public Sub SapNotif_CopyBack()
    Dim ws As Worksheet, r As Long, n As Long, g As Range
    Set ws = FindSheet()
    If Not ws Is Nothing Then
        ShowSheet ws, True
        For r = 3 To LastRow(ws)
            If Trim(ws.Cells(r, C_NO).Value) <> "" Then
                n = n + 1
                If g Is Nothing Then
                    Set g = ws.Range(ws.Cells(r, C_ID), ws.Cells(r, C_NO))
                Else
                    Set g = Union(g, ws.Range(ws.Cells(r, C_ID), ws.Cells(r, C_NO)))
                End If
                SetSt ws, r, ST_BACK, 1
            End If
        Next
    End If
    If n = 0 Then MsgBox "ยังไม่มีใบที่ได้เลขที่", vbExclamation, OUT_SHEET: Exit Sub
    MsgBox "จะคัดลอกเลขที่ " & n & " ใบ" & vbCrLf & "กด OK แล้วไปที่เว็บ หน้า แจ้ง SAP / K2 กด Ctrl+V ตรวจ แล้วกดบันทึกเลขที่", vbInformation, OUT_SHEET
    g.Copy                                          ' คัดลอกเป็นอย่างสุดท้าย ไม่ให้ข้อความใน clipboard หาย
End Sub

'======================================================================================
'  ส่วนที่ต้องใส่สคริปต์ที่อัดจาก SAP (Alt+F12 > Script Recording) เฉพาะบรรทัด session.
'  เปลี่ยนคำว่า session เป็น m_ses  ใส่แล้วจึงเปลี่ยน SAP_READY เป็น True ด้านบน
'  ห้ามใส่บรรทัดที่กด Save และห้ามใส่รหัสผ่านหรือชื่อผู้ใช้ SAP
'======================================================================================
Private Sub SAP_FillNotif(ws As Worksheet, ByVal r As Long)
    ' ตัวอย่าง (ชื่อ Transaction และ ID ช่องต้องเอาจากสคริปต์ที่อัดได้จริง):
    '   m_ses.FindById("wnd[0]/tbar[0]/okcd").Text = "/N<TCODE>"
    '   m_ses.FindById("wnd[0]").SendVKey 0
    '   m_ses.FindById("wnd[0]/usr/<ช่องหัวข้อ>").Text = ws.Cells(r, C_TITLE).Value
    '   m_ses.FindById("wnd[0]/usr/<ช่องเครื่อง>").Text = ws.Cells(r, C_MACH).Value
    '   m_ses.FindById("wnd[0]/usr/<ช่องเครื่องหยุด>").Selected = (ws.Cells(r, C_DOWN).Value = "X")
    Err.Raise vbObjectError + 1, OUT_SHEET, "ยังไม่ได้ใส่สคริปต์ (SAP_FillNotif)"
End Sub

' อ่านเลขที่จากแถบสถานะล่างของ SAP หลัง Save  (ผู้ใช้ตรวจอีกครั้งก่อนบันทึกเสมอ)
Private Function SAP_ReadNumber() As String
    On Error Resume Next
    If m_ses.FindById("wnd[0]/sbar").MessageType = "S" Then SAP_ReadNumber = PickNumber(m_ses.FindById("wnd[0]/sbar").Text)
End Function

' ใช้หน้าต่าง SAP ที่เปิดอยู่ล่าสุด
Private Function Attach() As Boolean
    Dim e As Object
    Set m_ses = Nothing
    On Error Resume Next
    Set e = GetObject("SAPGUI").GetScriptingEngine
    Set m_ses = e.ActiveSession
    If m_ses Is Nothing Then Set m_ses = e.Children(0).Children(0)
    On Error GoTo 0
    Attach = Not m_ses Is Nothing
    If Not Attach Then MsgBox "ไม่พบ SAP ที่ล็อกอินอยู่ หรือยังไม่ได้เปิดให้ใช้ SAP GUI Scripting", vbExclamation, OUT_SHEET
End Function

'================ ตัวช่วย ================
' ตัวเลขชุดยาวที่สุดในข้อความ (อย่างน้อย 6 หลัก)
Private Function PickNumber(ByVal s As String) As String
    Dim i As Long, c As String, cur As String, best As String
    For i = 1 To Len(s) + 1
        c = Mid(s, i, 1)
        If c Like "#" Then
            cur = cur & c
        Else
            If Len(cur) > Len(best) Then best = cur
            cur = ""
        End If
    Next
    If Len(best) >= 6 Then PickNumber = best
End Function

Private Function GoodNo(ByVal s As String) As Boolean
    Dim i As Long
    If Len(s) < 4 Or Len(s) > 20 Then Exit Function
    For i = 1 To Len(s)
        If Not (Mid(s, i, 1) Like "#") Then Exit Function
    Next
    GoodNo = True
End Function

Private Function NoUsed(ws As Worksheet, ByVal s As String, ByVal r0 As Long) As Boolean
    Dim r As Long
    For r = 3 To LastRow(ws)
        If r <> r0 And Trim(ws.Cells(r, C_NO).Value) = s Then NoUsed = True: Exit Function
    Next
End Function

' bWait = True : ใบที่กรอกแล้วรอเลขที่ / False : ใบถัดไปที่จะแจ้ง
Private Function FindRow(ws As Worksheet, ByVal bWait As Boolean) As Long
    Dim r As Long, st As String
    For r = 3 To LastRow(ws)
        st = ws.Cells(r, C_ST).Value
        If Trim(ws.Cells(r, C_NO).Value) = "" Then
            If bWait Then
                If st = ST_WAIT Then FindRow = r: Exit Function
            ElseIf st <> ST_WAIT And UCase(Trim(ws.Cells(r, C_PICK).Value)) = "Y" Then
                FindRow = r: Exit Function
            End If
        End If
    Next
End Function

Private Function Unsent(ws As Worksheet) As Long
    Dim r As Long, st As String
    For r = 3 To LastRow(ws)
        st = ws.Cells(r, C_ST).Value
        If st = ST_WAIT Or st = ST_DONE Then Unsent = Unsent + 1
    Next
End Function

Private Function LastRow(ws As Worksheet) As Long
    LastRow = ws.Cells(ws.Rows.Count, C_ID).End(xlUp).Row
End Function

' lvl: 1 = เสร็จ (เขียว) 2 = รอ (เหลือง) 3 = ไม่สำเร็จ (แดง)
Private Sub SetSt(ws As Worksheet, ByVal r As Long, ByVal s As String, ByVal lvl As Long)
    ws.Cells(r, C_ST).Value = s
    ws.Cells(r, C_ST).Interior.Color = Choose(lvl, RGB(220, 252, 231), RGB(254, 243, 199), RGB(254, 226, 226))
End Sub

Private Function FindSheet() As Worksheet
    On Error Resume Next
    Set FindSheet = ThisWorkbook.Worksheets(OUT_SHEET)
End Function

Private Function OutSheet(ByVal bClear As Boolean) As Worksheet
    Dim ws As Worksheet, bNew As Boolean
    Set ws = FindSheet()
    If ws Is Nothing Then
        Set ws = ThisWorkbook.Worksheets.Add(After:=ThisWorkbook.Worksheets(ThisWorkbook.Worksheets.Count))
        ws.Name = OUT_SHEET
        bNew = True
    End If
    Set OutSheet = ws
    AddButtons ws
    If Not (bClear Or bNew) Then Exit Function      ' เปิดไฟล์ใหม่: ไม่ลบรายการที่ค้างอยู่
    ws.Cells.Clear
    ws.Cells.NumberFormat = "@"                     ' Text ทั้งชีต : เลขศูนย์นำหน้าไม่หาย และข้อความไม่กลายเป็นสูตร
    ws.Range("A2:S2").Value = Array("เลขใบงานในเว็บ", "เลขที่ SAP", "แจ้ง", "สถานะ", "หน่วยซ่อม", "หัวข้อ", "เลขเครื่อง", "ชื่อเครื่อง", "Serial Number", "สถานที่", _
        "อาการ", "แก้ไขเบื้องต้น", "ความเร่งด่วน", "เครื่องหยุด", "วันที่หยุด", "เวลาหยุด", "ผู้แจ้ง", "วันที่แจ้ง", "เวลาแจ้ง")
    ws.Range("A1:S2").Font.Bold = True
    ws.Range("A2:S2").Interior.Color = RGB(226, 232, 240)
    ws.Rows(1).RowHeight = 66                       ' ที่ว่างด้านบนสำหรับปุ่ม
    ws.Range("A1").VerticalAlignment = xlBottom
    If bNew Then ws.Range("A1").Value = "กดปุ่ม ""แจ้งใน SAP"" ในเว็บซ่อมบำรุงก่อน แล้วคลิกปุ่ม 1": ws.Columns("A:S").ColumnWidth = 16
End Function

' ปุ่มคลิกด้านบนของชีต เรียงตามลำดับงาน
Private Sub AddButtons(ws As Worksheet)
    AddBtn ws, 1, BT1, 6, 130, "SapNotif_FromClipboard"
    AddBtn ws, 2, BT2, 146, 190, "SapNotif_Next"
    AddBtn ws, 3, BT3, 346, 190, "SapNotif_CopyBack"
End Sub

Private Sub AddBtn(ws As Worksheet, ByVal i As Long, ByVal sText As String, ByVal x As Double, ByVal w As Double, ByVal sMacro As String)
    Dim o As Object, k As Long
    For k = 1 To ws.Buttons.Count
        If ws.Buttons(k).Name = "SapNotifBtn" & i Then Exit Sub
    Next
    Set o = ws.Buttons.Add(x, 6, w, 32)
    o.Name = "SapNotifBtn" & i
    o.Caption = sText
    o.OnAction = "SapNotif." & sMacro
    On Error Resume Next                            ' การตกแต่ง: ไม่ได้ก็ยังกดได้
    o.Font.Size = 12
    o.Font.Bold = True
    o.Placement = 3                                 ' ไม่ขยับตามความกว้างคอลัมน์
End Sub

' Template ซ่อนชีตที่ไม่ได้ใช้ จึงต้องเปิดก่อนเสมอ
Private Sub ShowSheet(ws As Worksheet, ByVal bGo As Boolean)
    If ws.Visible <> xlSheetVisible Then ws.Visible = xlSheetVisible
    If Not bGo Then Exit Sub
    ws.Activate
    On Error Resume Next
    If Not ActiveWindow.FreezePanes Then            ' ปุ่มและหัวตารางอยู่กับที่เวลาเลื่อน
        ActiveWindow.ScrollRow = 1
        ActiveWindow.SplitColumn = 0
        ActiveWindow.SplitRow = 2
        ActiveWindow.FreezePanes = True
    End If
End Sub
