import {useEffect} from 'react';

export default function MainAuthRedirect({target}) {
  useEffect(() => { window.location.replace(target); }, [target]);
  return <p role="status" className="p-5 text-center">
    <a href={target} referrerPolicy="no-referrer" className="underline">Continue on main.opentill.io</a>
  </p>;
}
