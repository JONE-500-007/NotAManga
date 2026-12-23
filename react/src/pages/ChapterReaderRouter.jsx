import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { api } from "../api/client";
import { useLanguage } from "../context/LanguageContext";
import ReaderPage from "./ReaderPage";
import NovelReaderPage from "./NovelReaderPage";

export default function ChapterReaderRouter() {
  const { mangaId } = useParams();
  const { t } = useLanguage();
  const [workType, setWorkType] = useState(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    setWorkType(null);
    setNotFound(false);
    api
      .get(`/manga/${mangaId}`)
      .then((data) => setWorkType(data.work_type))
      .catch(() => setNotFound(true));
  }, [mangaId]);

  if (notFound) return <div className="page-loading">{t("reader.notFound")}</div>;
  if (!workType) return <div className="page-loading">{t("common.loading")}</div>;
  return workType === "novel" ? <NovelReaderPage /> : <ReaderPage />;
}
