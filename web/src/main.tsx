import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { Empty } from "./components/ui";
import Changes from "./pages/Changes";
import Downtime from "./pages/Downtime";
import Efficiency from "./pages/Efficiency";
import Errors from "./pages/Errors";
import Features, { FeatureDetail } from "./pages/Features";
import Incidents, { IncidentDetail } from "./pages/Incidents";
import { Namespaces, NodeDetail, Nodes, PodDetail, Pods } from "./pages/Infra";
import Monthly from "./pages/Monthly";
import Overview from "./pages/Overview";
import { ReleasesPage } from "./pages/Releases";
import RoutesPage, { RouteDetail, Trace } from "./pages/Routes";
import Services, { ServiceDetail } from "./pages/Services";
import "./styles.css";

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: false } } });

function NotFound() {
  return <Empty>Nothing lives at this address. <Link className="link" to="/">Go to the overview</Link>.</Empty>;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Layout>
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/features" element={<Features />} />
            <Route path="/features/:name" element={<FeatureDetail />} />
            <Route path="/incidents" element={<Incidents />} />
            <Route path="/incidents/:id" element={<IncidentDetail />} />
            <Route path="/errors" element={<Errors />} />
            <Route path="/downtime" element={<Downtime />} />
            <Route path="/releases" element={<ReleasesPage />} />
            <Route path="/releases/:service/:release" element={<ReleasesPage />} />
            <Route path="/monthly" element={<Monthly />} />
            <Route path="/efficiency" element={<Efficiency />} />
            <Route path="/changes" element={<Changes />} />
            <Route path="/services" element={<Services />} />
            <Route path="/services/:name" element={<ServiceDetail />} />
            <Route path="/routes" element={<RoutesPage />} />
            <Route path="/routes/detail" element={<RouteDetail />} />
            <Route path="/traces/:id" element={<Trace />} />
            <Route path="/pods" element={<Pods />} />
            <Route path="/pods/:name" element={<PodDetail />} />
            <Route path="/nodes" element={<Nodes />} />
            <Route path="/nodes/:name" element={<NodeDetail />} />
            <Route path="/namespaces" element={<Namespaces />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Layout>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
