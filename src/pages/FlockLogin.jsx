import { Navigate, useLocation } from 'react-router-dom';
import { operatorLoginTarget } from '@/lib/flockOperator';

export default function FlockLogin() {
  const { hash } = useLocation();
  return <Navigate to={operatorLoginTarget(hash)} replace />;
}
