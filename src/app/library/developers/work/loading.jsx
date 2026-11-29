import ListLoading from '@/components/ui/ListLoading'

// בזמן שהשרת מכין את רשימת המאגרים הנראים לצופה: הכותרת והלשוניות (layout) כבר מוצגות, ובמקום התוכן — שלד, מוכרז לקורא המסך.
// הפריטים עצמם נטענים אחר כך בלקוח, בהדרגה.
export default function DevelopersWorkLoading() {
  return <ListLoading rows={6} label="טוען את לוח העבודה…" />
}
